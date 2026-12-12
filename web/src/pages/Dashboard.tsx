import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarClock, CheckCircle2, ClipboardCheck, FileText, Sparkles } from 'lucide-react';
import { useApi } from '../lib/hooks';
import { fmtDate, timeAgo } from '../lib/format';
import type { Platform, PublishJob } from '../lib/types';
import { EmptyState, ErrorBox, PageHeader, PlatformIcon, Spinner, StatusBadge } from '../components/ui';

interface Stats {
  posts: { total: number; pendingApproval: number; approvedReady: number; rejected: number; scheduled: number; published: number; failed: number };
  jobs: Record<'queued' | 'scheduled' | 'processing' | 'published' | 'failed', number>;
  failedJobs: number;
  recentJobs: PublishJob[];
  upcoming: { id: string; topic: string; platforms: Platform[]; scheduledAt: string }[];
  last7Days: { day: string; published: number; failed: number }[];
}

export function Dashboard() {
  const { data, error, loading } = useApi<Stats>('/dashboard/stats', 4000);

  if (loading && !data) return <div className="grid h-64 place-items-center"><Spinner className="h-6 w-6 text-brand-600" /></div>;
  if (error && !data) return <ErrorBox message={error} />;
  if (!data) return null;

  const cards = [
    { label: 'Total posts', value: data.posts.total, icon: FileText, tone: 'text-brand-600 bg-brand-50' },
    { label: 'Scheduled posts', value: data.posts.scheduled, icon: CalendarClock, tone: 'text-violet-600 bg-violet-50' },
    { label: 'Published posts', value: data.posts.published, icon: CheckCircle2, tone: 'text-emerald-600 bg-emerald-50' },
    { label: 'Failed jobs', value: data.failedJobs, icon: AlertTriangle, tone: 'text-rose-600 bg-rose-50' },
  ];
  const pipeline: { key: keyof Stats['jobs']; label: string }[] = [
    { key: 'queued', label: 'Queued' },
    { key: 'scheduled', label: 'Scheduled' },
    { key: 'processing', label: 'Processing' },
    { key: 'published', label: 'Published' },
    { key: 'failed', label: 'Failed' },
  ];
  const maxDay = Math.max(1, ...data.last7Days.map((d) => d.published + d.failed));

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle="Live overview of your content pipeline · refreshes automatically"
        actions={<Link to="/studio" className="btn-primary"><Sparkles className="h-4 w-4" /> Create post</Link>}
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {cards.map(({ label, value, icon: Icon, tone }) => (
          <div key={label} className="card p-5">
            <div className={`mb-4 inline-flex rounded-xl p-2 ${tone}`}><Icon className="h-5 w-5" /></div>
            <p className="text-3xl font-extrabold tracking-tight text-slate-900">{value}</p>
            <p className="mt-0.5 text-sm text-slate-500">{label}</p>
          </div>
        ))}
      </div>

      {data.posts.pendingApproval > 0 && (
        <Link to="/posts?status=draft" className="mt-4 flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 hover:bg-amber-100">
          <ClipboardCheck className="h-5 w-5" />
          <span><b>{data.posts.pendingApproval}</b> draft{data.posts.pendingApproval > 1 ? 's' : ''} waiting for your approval</span>
          <span className="ml-auto font-semibold">Review →</span>
        </Link>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="card p-5 lg:col-span-2">
          <h2 className="mb-4 font-bold text-slate-900">Publishing pipeline <span className="font-normal text-slate-400">(per platform job)</span></h2>
          <div className="grid grid-cols-5 gap-2">
            {pipeline.map((p) => (
              <Link to={`/jobs?status=${p.key}`} key={p.key} className="rounded-xl border border-slate-100 p-3 text-center hover:border-slate-300">
                <p className="text-2xl font-extrabold text-slate-900">{data.jobs[p.key]}</p>
                <div className="mt-1.5 flex justify-center"><StatusBadge status={p.key} label={p.label} /></div>
              </Link>
            ))}
          </div>

          <h3 className="mb-3 mt-6 text-sm font-bold text-slate-900">Last 7 days</h3>
          <div className="flex items-end gap-3">
            {data.last7Days.map((d) => (
              <div key={d.day} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex h-24 w-full flex-col justify-end gap-0.5">
                  {d.failed > 0 && <div className="w-full rounded-t bg-rose-400" style={{ height: `${(d.failed / maxDay) * 100}%` }} title={`${d.failed} failed`} />}
                  <div className="w-full rounded-t bg-emerald-500" style={{ height: `${(d.published / maxDay) * 100}%`, minHeight: d.published ? 4 : 0 }} title={`${d.published} published`} />
                  {d.published + d.failed === 0 && <div className="h-1 w-full rounded bg-slate-100" />}
                </div>
                <span className="text-[10px] text-slate-400">{new Date(`${d.day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' })}{d.published ? ` · ${d.published}` : ''}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card p-5">
          <h2 className="mb-4 font-bold text-slate-900">Up next</h2>
          {data.upcoming.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing scheduled. Approve a post and pick a time.</p>
          ) : (
            <ul className="space-y-3">
              {data.upcoming.map((u) => (
                <li key={u.id}>
                  <Link to={`/posts/${u.id}`} className="flex items-start gap-3 rounded-xl p-2 hover:bg-slate-50">
                    <CalendarClock className="mt-0.5 h-4 w-4 text-violet-500" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-800">{u.topic}</p>
                      <p className="text-xs text-slate-500">{fmtDate(u.scheduledAt)} · {timeAgo(u.scheduledAt)}</p>
                    </div>
                    <div className="flex gap-1">{u.platforms.map((p) => <PlatformIcon key={p} platform={p} className="h-3.5 w-3.5" />)}</div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="card mt-6 overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4">
          <h2 className="font-bold text-slate-900">Recent job activity</h2>
          <Link to="/jobs" className="text-sm font-semibold text-brand-600">All jobs →</Link>
        </div>
        {data.recentJobs.length === 0 ? (
          <EmptyState icon={<Sparkles className="h-5 w-5" />} title="No publishing activity yet">
            Generate a post, approve it, and publish — jobs will show up here in real time.
          </EmptyState>
        ) : (
          <JobTable jobs={data.recentJobs} />
        )}
      </div>
    </div>
  );
}

export function JobTable({ jobs, onSelect }: { jobs: PublishJob[]; onSelect?: (j: PublishJob) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-y border-slate-100 bg-slate-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-5 py-2.5 font-semibold">Post</th>
            <th className="px-3 py-2.5 font-semibold">Platform</th>
            <th className="px-3 py-2.5 font-semibold">Status</th>
            <th className="px-3 py-2.5 font-semibold">Attempts</th>
            <th className="px-3 py-2.5 font-semibold">When</th>
            <th className="px-5 py-2.5 font-semibold">Last error</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {jobs.map((j) => (
            <tr key={j.id} onClick={() => onSelect?.(j)} className={onSelect ? 'cursor-pointer hover:bg-slate-50' : ''}>
              <td className="max-w-[260px] px-5 py-3">
                <Link to={`/posts/${j.postId}`} onClick={(e) => onSelect && e.preventDefault()} className="block truncate font-medium text-slate-800 hover:text-brand-600">
                  {j.postTopic ?? j.postId.slice(0, 8)}
                </Link>
              </td>
              <td className="px-3 py-3"><span className="inline-flex items-center gap-1.5 capitalize"><PlatformIcon platform={j.platform} /> {j.platform}</span></td>
              <td className="px-3 py-3"><StatusBadge status={j.status} /></td>
              <td className="px-3 py-3 tabular-nums text-slate-600">{j.attempts}/{j.maxAttempts}</td>
              <td className="whitespace-nowrap px-3 py-3 text-slate-500">
                {j.status === 'scheduled' ? `runs ${timeAgo(j.scheduledFor)}` : j.nextRetryAt && j.status === 'queued' ? `retry ${timeAgo(j.nextRetryAt)}` : timeAgo(j.updatedAt)}
              </td>
              <td className="max-w-[280px] truncate px-5 py-3 text-xs text-rose-600" title={j.lastError ?? ''}>{j.lastError ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
