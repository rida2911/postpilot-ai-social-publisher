-- PostPilot schema (PostgreSQL 13+; gen_random_uuid() is built in)

CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A business profile. verified_facts is the "source of truth" the AI validator checks claims against.
CREATE TABLE IF NOT EXISTS businesses (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  industry       TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  website        TEXT,
  verified_facts TEXT[] NOT NULL DEFAULT '{}',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_businesses_user ON businesses(user_id);

CREATE TABLE IF NOT EXISTS posts (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id        UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  topic              TEXT NOT NULL,
  audience           TEXT NOT NULL,
  tone               TEXT NOT NULL,
  platforms          TEXT[] NOT NULL CHECK (platforms <@ ARRAY['facebook','instagram']::TEXT[] AND cardinality(platforms) > 0),
  extra_instructions TEXT,
  -- current content (always equals the latest row in post_versions)
  caption            TEXT NOT NULL,
  hashtags           TEXT[] NOT NULL DEFAULT '{}',
  cta                TEXT NOT NULL DEFAULT '',
  image_idea         TEXT,
  version            INT NOT NULL DEFAULT 1,
  validation         JSONB NOT NULL DEFAULT '{}'::jsonb,
  ai_meta            JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- approval lifecycle
  approval_status    TEXT NOT NULL DEFAULT 'draft' CHECK (approval_status IN ('draft','approved','rejected')),
  approved_version   INT,
  approved_at        TIMESTAMPTZ,
  approved_by        UUID REFERENCES users(id),
  rejection_reason   TEXT,
  -- publishing lifecycle (aggregate of publish_jobs for this post)
  publish_status     TEXT CHECK (publish_status IN ('queued','scheduled','processing','published','failed')),
  scheduled_at       TIMESTAMPTZ,
  published_at       TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- publishing is only possible for the exact version a human approved
  CONSTRAINT approved_version_consistent CHECK (approval_status <> 'approved' OR approved_version IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_posts_user_created ON posts(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_publish_status ON posts(publish_status);

-- Every generated / regenerated / edited draft is kept (draft history).
CREATE TABLE IF NOT EXISTS post_versions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id     UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  version     INT NOT NULL,
  caption     TEXT NOT NULL,
  hashtags    TEXT[] NOT NULL DEFAULT '{}',
  cta         TEXT NOT NULL DEFAULT '',
  image_idea  TEXT,
  source      TEXT NOT NULL CHECK (source IN ('ai_generated','ai_regenerated','manual_edit')),
  validation  JSONB NOT NULL DEFAULT '{}'::jsonb,
  ai_meta     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (post_id, version)
);

-- Append-only audit trail: approval history + publishing events.
CREATE TABLE IF NOT EXISTS post_events (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id    UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  version    INT,
  actor_id   UUID REFERENCES users(id),
  action     TEXT NOT NULL CHECK (action IN (
               'generated','regenerated','edited','approved','rejected',
               'publish_requested','scheduled','schedule_cancelled','published','failed','retried')),
  comment    TEXT,
  meta       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_post_events_post ON post_events(post_id, created_at);

-- One row per (post, platform) publish. idempotency_key + the partial unique index make duplicates impossible.
CREATE TABLE IF NOT EXISTS publish_jobs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id          UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  platform         TEXT NOT NULL CHECK (platform IN ('facebook','instagram')),
  post_version     INT NOT NULL,
  idempotency_key  TEXT NOT NULL UNIQUE,
  status           TEXT NOT NULL CHECK (status IN ('queued','scheduled','processing','published','failed','cancelled')),
  provider         TEXT NOT NULL,
  attempts         INT NOT NULL DEFAULT 0,
  max_attempts     INT NOT NULL,
  scheduled_for    TIMESTAMPTZ,
  next_retry_at    TIMESTAMPTZ,
  last_error       TEXT,
  external_post_id TEXT,
  external_url     TEXT,
  started_at       TIMESTAMPTZ,
  completed_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_publish_jobs_active
  ON publish_jobs(post_id, platform) WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS idx_publish_jobs_status ON publish_jobs(status);

-- Every execution attempt of a publish job (job details / debugging).
CREATE TABLE IF NOT EXISTS job_attempts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id      UUID NOT NULL REFERENCES publish_jobs(id) ON DELETE CASCADE,
  attempt_no  INT NOT NULL,
  outcome     TEXT NOT NULL CHECK (outcome IN ('success','error','skipped')),
  error       TEXT,
  duration_ms INT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_job_attempts_job ON job_attempts(job_id, attempt_no);

-- HTTP-level idempotency (Idempotency-Key header on POST /publish and /schedule).
CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key          TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status_code  INT NOT NULL,
  response     JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

-- Storage for the clearly-labelled MOCK social network. Unique key = provider-side idempotency.
CREATE TABLE IF NOT EXISTS mock_social_posts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform        TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  external_id     TEXT NOT NULL,
  payload         JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
