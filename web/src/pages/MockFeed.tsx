import { Link } from 'react-router-dom';
import { Newspaper } from 'lucide-react';
import { useApi } from '../lib/hooks';
import { fmtDate } from '../lib/format';
import type { Platform } from '../lib/types';
import { EmptyState, PageHeader, PlatformIcon, Spinner } from '../components/ui';

interface FeedPost {
  id: string;
  platform: Platform;
  externalId: string;
  idempotencyKey: string;
  message: string;
  createdAt: string;
  postId: string;
  businessName: string;
}

export function MockFeed() {
  const { data, loading } = useApi<{ posts: FeedPost[] }>('/mock-feed', 4000);
  return (
    <div>
      <PageHeader
        title="Mock Feed"
        subtitle="What the clearly-labelled MOCK provider has 'published'. Each idempotency key appears at most once — retries never create duplicates."
      />
      {loading && !data ? (
        <Spinner className="h-5 w-5 text-brand-600" />
      ) : !data?.posts.length ? (
        <div className="card"><EmptyState icon={<Newspaper className="h-5 w-5" />} title="Nothing published yet">Approve and publish a post to see it land here.</EmptyState></div>
      ) : (
        <div className="mx-auto max-w-xl space-y-4">
          {data.posts.map((p) => (
            <div key={p.id} id={`${p.platform}-${p.externalId}`} className="card p-4">
              <div className="mb-2 flex items-center gap-2 text-sm">
                <PlatformIcon platform={p.platform} />
                <b>{p.businessName}</b>
                <span className="rounded bg-amber-100 px-1.5 text-[10px] font-bold text-amber-800">MOCK</span>
                <span className="ml-auto text-xs text-slate-400">{fmtDate(p.createdAt)}</span>
              </div>
              <p className="whitespace-pre-line text-sm text-slate-700">{p.message}</p>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 pt-2 font-mono text-[10px] text-slate-400">
                <span>id {p.externalId}</span>
                <span>key {p.idempotencyKey}</span>
                <Link to={`/posts/${p.postId}`} className="font-sans text-[11px] font-semibold text-brand-600">source post →</Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
