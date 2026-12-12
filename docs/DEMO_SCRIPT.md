# Demo video script (about 4 minutes)

Record with Loom or OBS on the **live URL**. Before you start, set `MOCK_FAILURE_RATE=0.4` so that retries happen during the recording.

1. **Login (10 s).** Open the live URL. The demo credentials are pre-filled. Click Sign in.
2. **Business profile (20 s).** Open *Business Profiles*. Point out that the **verified facts** are the only claims the AI may make.
3. **Generate (40 s).** Open *Create with AI*. Pick the topic "Weekend cold brew offer", the audience "College students", the tone *Playful*, and both platforms. Click Generate.
   - Talk through the pipeline steps while it runs: draft → fact-check → self-correct.
   - On the post page, show the Instagram and Facebook previews, and the model, token count and graph trace under the preview.
4. **Validation (40 s).** Edit the caption to *"Best coffee in Bengaluru! 50% off, guaranteed. Rated 4.9 stars"* and click Save.
   - The claim validation panel flags each claim, and **Approve is disabled**.
   - Fix the caption ("20% off cold brews this weekend") and save. Validation passes. Show the version history (v1, v2, v3).
5. **Regenerate (20 s).** Enter the feedback "shorter, more emojis" and click Regenerate. A new version appears in the history.
6. **Approve & publish (40 s).** Approve the post and show the audit trail entry. Click **Publish now**.
   - Watch the jobs go Queued → Processing → Published live. If a job fails, point out "auto-retry in Xs".
   - Open **Job details** to show the attempt log, the idempotency key and the BullMQ state. If you see "provider returned existing post", explain that the post was created on the first try, the response was lost, and the retry did not create a duplicate.
7. **Schedule (20 s).** Create a second post, approve it, and schedule it for about 2 minutes ahead. The Dashboard shows it in "Up next" with the status Scheduled.
8. **Failure path (20 s).** Create a post with `[simulate-fail]` in its caption, then approve and publish it. It retries 4 times and ends as **Failed**. Show the Failed jobs count on the Dashboard, then click **Retry now**.
9. **Mock Feed (10 s).** Each publish appears exactly once and carries the MOCK label.
10. **Code tour (40 s).** Show the repo structure. Then show `contentGraph.ts` (the LangGraph graph), `claimRules.ts`, `processor.ts` (claim, idempotency and retry decisions), `001_init.sql` (the partial unique index), and the CI run with 42 passing tests.

## Likely interview questions and short answers

- **What if the worker crashes mid-publish?** BullMQ's stalled-job detection re-runs the job. The DB claim accepts `processing`, so the job can be picked up again, and the provider idempotency key prevents a second post. The reconciler also requeues anything stuck for more than 10 minutes.
- **Why commit to Postgres before enqueueing?** So the worker never receives a job ID that doesn't exist yet. If Redis is down, the row stays `queued` and the reconciler enqueues it later.
- **Why re-check approval inside the worker?** The post could be edited between enqueueing and running the job. The worker refuses to publish anything except the exact approved version.
- **Why both rules and an AI fact-check?** The rules are deterministic, cheap and testable, and they can't be talked out of a decision. The LLM catches softer, contextual claims. If the LLM is down, validation falls back to rules only, and the approval gate always re-runs the rules.
- **How would you scale this?** Run more `worker` replicas (already in docker-compose). Jobs are claimed atomically, so this is safe. Beyond that: per-platform rate limiting with BullMQ's limiter, and read replicas for the dashboard.
