# PostPilot — AI Social Media Content & Publishing Automation

PostPilot lets a business generate Facebook and Instagram posts with AI. A person reviews and approves each post, and the post is then published right away or at a scheduled time through a background queue. That queue retries failed attempts and never publishes the same post twice.

| | |
|---|---|
| **Live app** | https://postpilot-hcpi.onrender.com (free Render instance — first load after idle can take ~50 s) |
| **Demo login** | `demo@postpilot.app` / `Demo@1234` (pre-filled on the login page) |
| **Queue inspector** | `/admin/queues` (Bull Board, basic auth: `admin` / value of `BULL_BOARD_PASSWORD`) |
| **Health** | `/api/health` → Postgres + Redis status |

> **Publishing is mocked:** posts go to a clearly labelled MOCK provider ("Mock Feed" page). A real Meta Graph API provider is included behind `PUBLISH_PROVIDER=meta`.

---

## Features

**1. AI content generation**
- Inputs: business profile, topic, target audience, tone (8 presets), platforms, optional extra instructions.
- Output: caption, 5–12 hashtags, CTA, and an image idea, rendered in realistic **Facebook and Instagram previews**.
- **Regenerate with feedback** (e.g. "shorter, mention free Wi-Fi"). Manual **edit** is supported too. Every version is kept.
- A **LangGraph** state machine orchestrates `generate → validate → (revise → validate)*`, so the AI corrects its own unsupported claims before a person sees the draft.

**2. Unsupported-claim validation**
- Every business has **verified facts**, which act as the source of truth.
- A deterministic **rules engine** flags guarantees, health and financial claims, "best in town / #1 / award-winning" style claims, and any figure (%, ₹/$ prices, ratings, "10,000 customers", "since 2012") that isn't in the verified facts.
- An **AI fact-check** pass (a separate LLM call at temperature 0) catches softer unsupported claims such as an unverified origin or opening hours.
- **Approval is blocked** while there are blocking issues. The rules run again at approval time against the *current* facts, so nothing slips through.

**3. Approval workflow**
- Approve / Reject (a reason is required) / Edit / Regenerate. Every action is recorded in an append-only audit trail.
- Approval is tied to the **exact version** approved. If approved content is edited, the approval is revoked. Optimistic concurrency (`expectedVersion`) stops anyone approving a stale version.
- Content is **locked** while a post is queued, scheduled or published. Cancelling the schedule unlocks it.

**4. Publishing & automation**
- **Publish now** or **schedule** (as a BullMQ delayed job). Scheduled posts can be cancelled, rescheduled or moved to "now".
- One job per post × platform, processed by a BullMQ worker with **automatic retries and exponential backoff** (default 4 attempts: 3 s, 6 s, 12 s).
- Errors are classified as **retryable** (5xx, 429, timeouts) or **permanent** (bad credentials, invalid content). Permanent errors fail immediately.
- **Manual "Retry now"** is available once automatic retries are used up.
- A **self-healing reconciler** re-enqueues jobs that exist in Postgres but are missing from Redis (for example after a Redis flush or a free-tier restart), and also re-enqueues jobs stuck in `processing`.

**5. Dashboard**
- Totals for posts, scheduled posts, published posts and failed jobs. A pipeline view shows Queued / Scheduled / Processing / Published / Failed counts, alongside a 7-day chart, the next scheduled posts, and recent job activity. All of it refreshes live.
- A jobs page with filters and a **job detail drawer**: attempt log with durations and errors, idempotency key, external post id, and the live BullMQ state read from Redis.

---

## Architecture

```mermaid
flowchart LR
  UI[React + Vite SPA] -->|REST /api, JWT| API[Express API · TypeScript]
  API -->|zod-validated| PG[(PostgreSQL)]
  API -->|LangGraph pipeline| LLM[Gemini / OpenAI-compatible LLM]
  API -->|enqueue jobId = publish_job.id| R[(Redis · BullMQ)]
  R --> W[BullMQ Worker]
  W -->|claim + record attempts| PG
  W -->|idempotency key| P{Publish provider}
  P --> M[MOCK provider]
  P -.optional.-> META[Meta Graph API]
  REC[Reconciler · 60s] -->|re-enqueue orphans| R
```

```
server/src
├── ai/              LLM clients (Gemini, OpenAI-compatible, labelled mock), prompts,
│                    LangGraph content graph, deterministic claim rules
├── auth/            JWT login/register, requireAuth middleware
├── db/              pg pool, transactional SQL migrations, demo seed
├── lib/             error handling, idempotency-key middleware, logger
└── modules/
    ├── businesses/  business profiles + verified facts
    ├── posts/       generate / edit / regenerate / validate / approve / reject / publish
    ├── publishing/  queue, worker, processor, reconciler, providers (mock, meta)
    └── dashboard/   stats, jobs, mock feed
web/src              React pages: Dashboard, Studio, Posts, Post detail, Jobs, Businesses, Mock Feed
```

**Stack:** React 19, TypeScript, Vite, Tailwind · Node 22, Express 5, zod · PostgreSQL (raw SQL via `pg`) · Redis + BullMQ · LangGraph.js · Vitest + Supertest · Docker · GitHub Actions.

### Why these choices
- **Raw SQL + migrations instead of an ORM:** the reliability logic depends on SQL features such as `SELECT … FOR UPDATE`, partial unique indexes, conditional `UPDATE … RETURNING` claims and advisory locks, so it is clearer to write the SQL directly.
- **Postgres is the source of truth and Redis is the transport.** Job rows are committed *before* they are enqueued. If enqueueing fails, the reconciler fixes it later, so a job is never lost.
- **The API and worker share one codebase.** On a single free instance the worker runs inside the API process (`RUN_WORKER_IN_API=true`). In docker-compose it runs as separate, horizontally scaled `worker` containers.

---

## Reliability: how duplicate publishing is prevented

Delivery is *at least once*, so duplicates must be stopped at every layer:

| Layer | Mechanism |
|---|---|
| HTTP | `Idempotency-Key` header on `POST /posts/:id/publish`. The first response is stored and later requests replay it (`Idempotent-Replayed: true`). Reusing a key with a different body → 422. |
| Database | Deterministic `idempotency_key = pub:{post}:{platform}:v{version}:g{generation}` (UNIQUE), **plus** a partial unique index `(post_id, platform) WHERE status <> 'cancelled'`. Concurrent double-clicks can't create a second job. |
| Queue | BullMQ `jobId = publish_jobs.id`, so Redis refuses to hold two copies of the same job. |
| Worker | An already `published` job is skipped. The job is claimed atomically with `UPDATE … WHERE status IN (…) RETURNING`. The post must **still be approved at the job's version** (defence in depth). |
| Provider | The idempotency key is sent to the provider. The mock enforces it with a unique constraint and returns the existing post on replay. |

The mock provider deliberately simulates the hard case: **the post is created, but the response is lost** (a timeout). The retry reuses the same key and gets the existing post back, so no duplicate is created. You can see this in the job's attempt log ("provider returned existing post").

### Status model
- Post approval: `draft → approved | rejected` (editing resets to `draft`).
- Job: `queued | scheduled → processing → published`. On failure it goes `→ queued` (retry pending) or, after the last attempt, `→ failed`. `cancelled` is used for cancelled schedules.
- A post's publish status is aggregated from its platform jobs: Queued, Scheduled, Processing, Published or Failed.

---

## Data model

| Table | Purpose |
|---|---|
| `users` | Accounts (bcrypt hashed passwords) |
| `businesses` | Profile + `verified_facts TEXT[]` (validation source of truth) |
| `posts` | Current content, version, validation report (JSONB), AI metadata, approval and publish state |
| `post_versions` | Every generated / regenerated / edited draft (draft history) |
| `post_events` | Append-only audit trail: generated, edited, approved, rejected, scheduled, published, failed, retried… |
| `publish_jobs` | One row per post × platform: status, attempts, schedule, errors, external id, idempotency key |
| `job_attempts` | Each execution attempt with outcome, error and duration |
| `idempotency_keys` | Stored HTTP responses for the Idempotency-Key header |
| `mock_social_posts` | The mock "social network" (unique idempotency key) |

The schema lives in [`server/src/db/migrations/001_init.sql`](server/src/db/migrations/001_init.sql).

---

## API (all under `/api`, JWT bearer auth except auth/health/config)

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/login`, `/auth/register` · GET `/auth/me` | JWT |
| GET/POST/PUT | `/businesses`, `/businesses/:id` | profile + verified facts |
| POST | `/posts/generate` | runs the LangGraph pipeline, creates draft v1 (rate-limited) |
| GET | `/posts?status=&q=` · `/posts/:id` | detail includes versions, events, jobs |
| PUT | `/posts/:id/content` | manual edit → new version, re-validated |
| POST | `/posts/:id/regenerate` | `{ feedback? }` |
| POST | `/posts/:id/validate` | re-run rules + AI fact-check |
| POST | `/posts/:id/approve` · `/posts/:id/reject` | approve is blocked by validation errors; reject needs a reason |
| POST | `/posts/:id/publish` | `{ mode: "now" }` or `{ mode: "schedule", scheduledAt }`, supports `Idempotency-Key` |
| POST | `/posts/:id/cancel-schedule` | |
| GET | `/dashboard/stats` · `/jobs?status=` · `/jobs/:id` | job detail includes attempt log + live Redis state |
| POST | `/jobs/:id/retry` | manual retry of a failed job |
| GET | `/mock-feed` · `/health` · `/config` | |

Errors always come back as `{ "error": { "code", "message", "details?" } }`, for example `VALIDATION_ERROR` (400, with field paths), `NOT_APPROVED` (409), `VALIDATION_BLOCKED` (422, with the blocking claims), `VERSION_CONFLICT`, `POST_LOCKED` and `AI_PROVIDER_ERROR` (502).

---

## Running locally

### Option A: Docker (one command)
```bash
cp .env.example .env          # optionally add GEMINI_API_KEY
docker compose up --build     # → http://localhost:4000  (API + 2 workers + Postgres + Redis)
```

### Option B: Node
Requires Node 22, PostgreSQL 13+ and Redis 6+.
```bash
cp .env.example server/.env   # set DATABASE_URL, REDIS_URL, JWT_SECRET, GEMINI_API_KEY
npm run install:all
npm run dev:api               # :4000 — migrates + seeds demo data automatically
npm run dev:web               # :5173 — proxies /api to :4000
```

### AI provider
- **Gemini (recommended, free key):** set `GEMINI_API_KEY` from https://aistudio.google.com/apikey. The default model is `gemini-flash-latest`, and the client falls back to other Flash ids if a model is retired.
- **Any OpenAI-compatible API:** set `OPENAI_API_KEY` (+ `OPENAI_BASE_URL`, `OPENAI_MODEL`). This works with OpenAI, Groq or OpenRouter.
- **No key:** the app uses a template generator that is labelled **MOCK** everywhere in the UI, so the workflow can still be demoed offline and in CI.

### Key environment variables
| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET` | — | required |
| `DATABASE_SSL` | `false` | set `true` for Neon/Supabase |
| `AI_PROVIDER` | `auto` | `auto \| gemini \| openai \| mock` |
| `AI_MAX_REVISIONS` | `2` | self-correction loop limit |
| `PUBLISH_PROVIDER` | `mock` | `mock \| meta` |
| `MOCK_FAILURE_RATE` | `0.25` | share of mock attempts that fail, to demo retries |
| `PUBLISH_MAX_ATTEMPTS` / `PUBLISH_BACKOFF_MS` | `4` / `3000` | retry policy |
| `RUN_WORKER_IN_API` | `true` | run the worker inside the API process |
| `BULL_BOARD_PASSWORD` | — | enables `/admin/queues` |

`.env.example` lists the full set.

---

## Testing

```bash
cd server && npm test        # needs Postgres + Redis (TEST_DATABASE_URL / TEST_REDIS_URL)
```
There are **42 tests** in 6 files, and CI runs them against real Postgres and Redis service containers:
- `claimRules`: unsupported numbers, prices, years, guarantees, health claims, superlatives, platform limits.
- `contentGraph`: the LangGraph pipeline's self-correction loop, the max-revision stop, merging of AI fact-check findings, and the rules-only fallback when the LLM is down.
- `llm`: request shape for Gemini and OpenAI-compatible APIs, model fallback on 404, retryable error classification, JSON repair retry.
- `api`: auth, input validation, approval gating, approval revocation on edit, version conflicts, idempotent publishing under concurrent requests, locking, schedule/cancel/reschedule.
- `publishing`: processor idempotency, approval re-check, retry → final failure, non-retryable errors, mock provider de-duplication after a lost response.
- `worker.e2e`: a real BullMQ worker that publishes exactly once, retries with backoff until it fails, and is recovered by the reconciler after Redis data loss.

---

## Deployment (Render, free tier)

1. Push this repo to GitHub.
2. Render → **New + → Blueprint** → select the repo. `render.yaml` creates **Postgres**, **Redis (Key Value, `noeviction`)** and the **Docker web service**.
3. In the web service's **Environment**, set `GEMINI_API_KEY` (and optionally `BULL_BOARD_PASSWORD`).
4. Open the URL. Migrations and the demo seed run automatically on boot.

Free web services sleep after about 15 minutes idle. Delayed BullMQ jobs are kept in Redis and run as soon as the instance wakes. To keep scheduled posts punctual, point a free uptime pinger at `/api/health`, or run on a paid instance with a separate worker.

Any Docker host works the same way. On Railway or Fly, use managed Postgres and Redis and set the env vars above. With Neon or Upstash, set `DATABASE_SSL=true` and use the `rediss://` URL.

---

## Trade-offs & what I'd do next
- Real Meta publishing needs app review and long-lived page tokens. The provider is implemented, but the demo uses the mock.
- Instagram needs an image. Next steps would be image upload to S3 (or AI image generation) from the "image idea".
- Roles (creator vs approver) with a separate approver requirement, multi-workspace support, and SSE/WebSocket push instead of polling.
- An OpenTelemetry trace per job, a dead-letter queue alert (Slack/email) on final failure, and per-tenant rate limits for the Meta API.
