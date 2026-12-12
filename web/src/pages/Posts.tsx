import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FileText, Search, Sparkles } from 'lucide-react';
import { useApi } from '../lib/hooks';
import { cx, timeAgo } from '../lib/format';
import type { Post } from '../lib/types';
import { EmptyState, ErrorBox, PageHeader, PlatformIcon, PostStatus, Spinner } from '../components/ui';

const FILTERS = [
  ['all', 'All'],
  ['draft', 'Needs review'],
  ['approved', 'Approved'],
  ['rejected', 'Rejected'],
  ['scheduled', 'Scheduled'],
  ['queued', 'Queued'],
  ['processing', 'Processing'],
  ['published', 'Published'],
  ['failed', 'Failed'],
] as const;

export function Posts() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'all';
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const { data, error, loading } = useApi<{ posts: Post[]; total: number }>(
    `/posts?status=${status}${query ? `&q=${encodeURIComponent(query)}` : ''}`,
    5000,
  );

  return (
    <div>
      <PageHeader
        title="Posts & Approvals"
        subtitle="Review AI drafts, approve them, and track where each post is."
        actions={<Link to="/studio" className="btn-primary"><Sparkles className="h-4 w-4" /> New post</Link>}
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1 rounded-xl bg-white p-1 ring-1 ring-slate-200">
          {FILTERS.map(([key, label]) => (
            <button key={key} onClick={() => setParams(key === 'all' ? {} : { status: key })}
              className={cx('rounded-lg px-3 py-1.5 text-xs font-semibold', status === key ? 'bg-ink text-white' : 'text-slate-600 hover:bg-slate-100')}>
              {label}
            </button>
          ))}
        </div>
        <form className="relative ml-auto" onSubmit={(e) => { e.preventDefault(); setQuery(q); }}>
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input className="input w-64 pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search topic or caption" />
        </form>
      </div>

      {error && <ErrorBox message={error} />}
      <div className="card overflow-hidden">
        {loading && !data ? (
          <div className="grid h-40 place-items-center"><Spinner className="h-5 w-5 text-brand-600" /></div>
        ) : !data?.posts.length ? (
          <EmptyState icon={<FileText className="h-5 w-5" />} title="No posts here">
            {status === 'all' ? <>Head to <Link className="font-semibold text-brand-600" to="/studio">Create with AI</Link> to generate your first post.</> : 'Try another filter.'}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.posts.map((p) => (
              <li key={p.id}>
                <Link to={`/posts/${p.id}`} className="flex items-center gap-4 px-5 py-4 hover:bg-slate-50">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate font-semibold text-slate-900">{p.topic}</p>
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 text-[11px] font-bold text-slate-500">v{p.version}</span>
                      {p.validation?.passed === false && <span className="shrink-0 rounded bg-rose-50 px-1.5 text-[11px] font-semibold text-rose-600">claims flagged</span>}
                    </div>
                    <p className="mt-0.5 truncate text-sm text-slate-500">{p.caption}</p>
                  </div>
                  <div className="hidden gap-1 sm:flex">{p.platforms.map((pl) => <PlatformIcon key={pl} platform={pl} />)}</div>
                  <div className="hidden w-28 text-right text-xs text-slate-400 md:block">{p.businessName}</div>
                  <div className="w-36 text-right"><PostStatus approvalStatus={p.approvalStatus} publishStatus={p.publishStatus} /></div>
                  <div className="hidden w-16 text-right text-xs text-slate-400 lg:block">{timeAgo(p.updatedAt)}</div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
