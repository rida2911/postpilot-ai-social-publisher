import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Activity, CheckCircle2, ExternalLink, RotateCw, SkipForward, X, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { cx, fmtDate } from '../lib/format';
import type { JobDetail, PublishJob } from '../lib/types';
import { EmptyState, ErrorBox, PageHeader, PlatformIcon, Spinner, StatusBadge, useToast } from '../components/ui';
import { JobTable } from './Dashboard';
import { useAuth } from '../lib/auth';

const FILTERS = ['all', 'queued', 'scheduled', 'processing', 'published', 'failed', 'cancelled'];

export function Jobs() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'all';
  const open = params.get('open');
  const { config } = useAuth();
  const { data, error, loading } = useApi<{ jobs: PublishJob[] }>(`/jobs?status=${status}`, 3000);

  const setOpen = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('open', id);
    else next.delete('open');
    setParams(next);
  };

  return (
    <div>
      <PageHeader
        title="Publishing Jobs"
        subtitle={`One job per post × platform, processed by a BullMQ worker with up to ${config?.maxAttempts ?? 4} automatic attempts (exponential backoff).`}
        actions={config?.queueDashboard ? <a href="/admin/queues" target="_blank" rel="noreferrer" className="btn-secondary"><ExternalLink className="h-4 w-4" /> Queue inspector</a> : undefined}
      />
      {config?.publishProvider === 'mock' && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <b>MOCK publishing provider.</b> No real Facebook/Instagram calls are made. It randomly fails ~{Math.round((config.mockFailureRate ?? 0) * 100)}% of attempts
          (half of them <i>after</i> the post was created) so you can watch retries and idempotent de-duplication. Put <code>[simulate-fail]</code> in a caption to force a permanent failure.
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-1 rounded-xl bg-white p-1 ring-1 ring-slate-200 w-fit">
        {FILTERS.map((f) => (
          <button key={f} onClick={() => setParams(f === 'all' ? {} : { status: f })}
            className={cx('rounded-lg px-3 py-1.5 text-xs font-semibold capitalize', status === f ? 'bg-ink text-white' : 'text-slate-600 hover:bg-slate-100')}>
            {f}
          </button>
        ))}
      </div>
      {error && <ErrorBox message={error} />}
      <div className="card overflow-hidden">
        {loading && !data ? (
          <div className="grid h-40 place-items-center"><Spinner className="h-5 w-5 text-brand-600" /></div>
        ) : !data?.jobs.length ? (
          <EmptyState icon={<Activity className="h-5 w-5" />} title="No jobs">Approved posts you publish or schedule appear here.</EmptyState>
        ) : (
          <JobTable jobs={data.jobs} onSelect={(j) => setOpen(j.id)} />
        )}
      </div>
      {open && <JobDrawer id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function JobDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useToast();
  const { data, error, reload } = useApi<{ job: JobDetail }>(`/jobs/${id}`, 2500);
  const [busy, setBusy] = useState(false);
  const job = data?.job;

  const retry = async () => {
    setBusy(true);
    try {
      await api(`/jobs/${id}/retry`, { body: {} });
      toast('success', 'Job re-queued');
      await reload();
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/30" onClick={onClose}>
      <aside className="h-full w-full max-w-md overflow-y-auto bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">Job details</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        {error && <ErrorBox message={error} />}
        {!job ? (
          <Spinner className="h-5 w-5 text-brand-600" />
        ) : (
          <div className="space-y-5 text-sm">
            <div className="flex items-center gap-2">
              <PlatformIcon platform={job.platform} className="h-5 w-5" />
              <span className="font-semibold capitalize">{job.platform}</span>
              <span className="ml-auto"><StatusBadge status={job.status} /></span>
            </div>
            <Link to={`/posts/${job.postId}`} className="block rounded-xl bg-slate-50 p-3 hover:bg-slate-100">
              <p className="text-xs text-slate-500">{job.businessName}</p>
              <p className="font-semibold text-slate-800">{job.postTopic}</p>
              <p className="text-xs text-brand-600">Open post (v{job.postVersion}) →</p>
            </Link>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
              <Field k="Attempts" v={`${job.attempts} / ${job.maxAttempts}`} />
              <Field k="Provider" v={job.provider === 'mock' ? 'MOCK provider' : job.provider} />
              <Field k="Created" v={fmtDate(job.createdAt)} />
              <Field k="Scheduled for" v={fmtDate(job.scheduledFor)} />
              <Field k="Started" v={fmtDate(job.startedAt)} />
              <Field k="Completed" v={fmtDate(job.completedAt)} />
              <Field k="External post id" v={job.externalPostId ?? '—'} mono />
              <Field k="Queue state (Redis)" v={String(job.queue?.state ?? 'removed')} />
              <div className="col-span-2"><Field k="Idempotency key" v={job.idempotencyKey} mono /></div>
            </dl>
            {job.lastError && <ErrorBox message={job.lastError} />}
            {job.status === 'failed' && (
              <button className="btn-primary w-full" onClick={retry} disabled={busy}>
                {busy ? <Spinner /> : <RotateCw className="h-4 w-4" />} Retry now
              </button>
            )}
            <div>
              <h3 className="mb-3 font-bold text-slate-900">Attempt log</h3>
              {job.attemptLog.length === 0 ? (
                <p className="text-xs text-slate-500">No attempts yet.</p>
              ) : (
                <ol className="space-y-2">
                  {job.attemptLog.map((a, i) => (
                    <li key={i} className="flex gap-3 rounded-xl border border-slate-100 p-3">
                      {a.outcome === 'success' ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" /> : a.outcome === 'skipped' ? <SkipForward className="h-4 w-4 shrink-0 text-slate-400" /> : <XCircle className="h-4 w-4 shrink-0 text-rose-500" />}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold">
                          Attempt {a.attemptNo} · <span className="capitalize">{a.outcome}</span>
                          {a.durationMs != null && <span className="font-normal text-slate-400"> · {a.durationMs}ms</span>}
                        </p>
                        {a.error && <p className={cx('mt-0.5 break-words text-xs', a.outcome === 'success' ? 'text-slate-500' : 'text-rose-600')}>{a.error}</p>}
                        <p className="text-[11px] text-slate-400">{fmtDate(a.createdAt)}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

function Field({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-slate-400">{k}</dt>
      <dd className={cx('break-all font-medium text-slate-800', mono && 'font-mono text-[11px]')}>{v}</dd>
    </div>
  );
}
