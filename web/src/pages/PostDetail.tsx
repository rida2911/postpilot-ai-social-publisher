import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, Ban, Bot, CalendarClock, CheckCircle2, Clock, History, Lock, RefreshCw, RotateCcw, Save, Send, ThumbsDown, ThumbsUp, Trash2, XCircle,
} from 'lucide-react';
import { api, ApiError, newIdempotencyKey } from '../lib/api';
import { useApi } from '../lib/hooks';
import { cx, fmtDate, timeAgo, toLocalInput } from '../lib/format';
import type { Platform, Post, PostEvent, PostVersion, PublishJob, ValidationIssue } from '../lib/types';
import { ErrorBox, Modal, PlatformIcon, PostStatus, Spinner, StatusBadge, useToast } from '../components/ui';
import { PostPreview } from '../components/PostPreview';
import { ValidationPanel } from '../components/ValidationPanel';

interface Detail {
  post: Post;
  versions: PostVersion[];
  events: PostEvent[];
  jobs: PublishJob[];
}

const parseTags = (s: string) => s.split(/[\s,]+/).map((t) => t.replace(/^#+/, '').trim()).filter(Boolean);

export function PostDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [poll, setPoll] = useState<number | undefined>(undefined);
  const { data, error, loading, reload, setData } = useApi<Detail>(`/posts/${id}`, poll);
  const post = data?.post;

  // poll while anything is moving through the queue
  useEffect(() => {
    const active = data?.jobs.some((j) => ['queued', 'processing', 'scheduled'].includes(j.status));
    setPoll(active ? 2500 : undefined);
  }, [data?.jobs]);

  // editor state, synced when a new version arrives
  const [caption, setCaption] = useState('');
  const [tags, setTags] = useState('');
  const [cta, setCta] = useState('');
  const [imageIdea, setImageIdea] = useState('');
  const loadedVersion = useRef<number | null>(null);
  useEffect(() => {
    if (post && loadedVersion.current !== post.version) {
      loadedVersion.current = post.version;
      setCaption(post.caption);
      setTags(post.hashtags.map((h) => `#${h}`).join(' '));
      setCta(post.cta);
      setImageIdea(post.imageIdea ?? '');
    }
  }, [post]);

  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [blocked, setBlocked] = useState<ValidationIssue[] | null>(null);
  const [scheduleAt, setScheduleAt] = useState(() => toLocalInput(new Date(Date.now() + 15 * 60_000)));
  const [previewTab, setPreviewTab] = useState<Platform>('instagram');
  const publishKey = useRef<string>(newIdempotencyKey());

  useEffect(() => {
    if (post && !post.platforms.includes(previewTab)) setPreviewTab(post.platforms[0]);
  }, [post, previewTab]);

  const dirty = useMemo(
    () =>
      !!post &&
      (caption !== post.caption || parseTags(tags).join(' ') !== post.hashtags.join(' ') || cta !== post.cta || imageIdea !== (post.imageIdea ?? '')),
    [post, caption, tags, cta, imageIdea],
  );

  if (loading && !data) return <div className="grid h-64 place-items-center"><Spinner className="h-6 w-6 text-brand-600" /></div>;
  if (error && !data) return <ErrorBox message={error} />;
  if (!post || !data) return null;

  const locked = !!post.publishStatus;
  const isApproved = post.approvalStatus === 'approved' && post.approvedVersion === post.version;
  const errors = post.validation.issues?.filter((i) => i.severity === 'error') ?? [];

  const run = async (label: string, fn: () => Promise<unknown>, success?: string) => {
    setBusy(label);
    try {
      await fn();
      if (success) toast('success', success);
      await reload();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_BLOCKED') setBlocked(e.details as ValidationIssue[]);
      toast('error', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const saveEdit = () =>
    run('save', () =>
      api<{ post: Post }>(`/posts/${post.id}/content`, {
        method: 'PUT',
        body: { caption, hashtags: parseTags(tags), cta, imageIdea, expectedVersion: post.version },
      }).then((r) => setData((d) => (d ? { ...d, post: r.post } : d))),
      'Saved as a new version and re-validated',
    );
  const regenerate = () =>
    run('regen', () => api(`/posts/${post.id}/regenerate`, { body: { feedback: feedback || null } }).then(() => setFeedback('')), 'New AI version generated');
  const approve = () => run('approve', () => api(`/posts/${post.id}/approve`, { body: { expectedVersion: post.version } }), `Version ${post.version} approved`);
  const reject = () =>
    run('reject', () => api(`/posts/${post.id}/reject`, { body: { reason } }).then(() => { setRejectOpen(false); setReason(''); }), 'Post rejected');
  const publish = (mode: 'now' | 'schedule') =>
    run(
      mode,
      () =>
        api(`/posts/${post.id}/publish`, {
          body: mode === 'now' ? { mode } : { mode, scheduledAt: new Date(scheduleAt).toISOString() },
          headers: { 'Idempotency-Key': `${publishKey.current}-${mode}-${mode === 'schedule' ? scheduleAt : ''}` },
        }),
      mode === 'now' ? 'Queued for publishing' : 'Scheduled',
    );
  const cancelSchedule = () => run('cancel', () => api(`/posts/${post.id}/cancel-schedule`, { body: {} }).then(() => { publishKey.current = newIdempotencyKey(); }), 'Schedule cancelled — the post is editable again');
  const retry = (jobId: string) => run(`retry-${jobId}`, () => api(`/jobs/${jobId}/retry`, { body: {} }), 'Job re-queued');
  const remove = async () => {
    if (!confirm('Delete this draft permanently?')) return;
    await run('delete', () => api(`/posts/${post.id}`, { method: 'DELETE' }), 'Draft deleted');
    nav('/posts');
  };
  const loadVersion = (v: PostVersion) => {
    setCaption(v.caption);
    setTags(v.hashtags.map((h) => `#${h}`).join(' '));
    setCta(v.cta);
    setImageIdea(v.imageIdea ?? '');
    toast('info', `Loaded v${v.version} into the editor — save to make it current.`);
  };

  const previewProps = { businessName: post.businessName, caption, cta, hashtags: parseTags(tags), imageIdea };

  return (
    <div>
      <Link to="/posts" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> All posts
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <PostStatus approvalStatus={post.approvalStatus} publishStatus={post.publishStatus} />
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">v{post.version}</span>
            {post.platforms.map((p) => <PlatformIcon key={p} platform={p} />)}
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{post.topic}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {post.businessName} · for {post.audience} · <span className="capitalize">{post.tone}</span> tone
          </p>
        </div>
        {!locked && (
          <button onClick={remove} className="btn-ghost text-rose-600"><Trash2 className="h-4 w-4" /> Delete</button>
        )}
      </div>

      {post.approvalStatus === 'rejected' && post.rejectionReason && (
        <div className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <b>Rejected:</b> {post.rejectionReason} — edit or regenerate to create a new version for review.
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-12">
        {/* ---------- editor ---------- */}
        <div className="space-y-6 xl:col-span-5">
          <div className="card p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-bold text-slate-900">Content</h2>
              {locked && <span className="flex items-center gap-1 text-xs font-semibold text-slate-500"><Lock className="h-3.5 w-3.5" /> Locked while {post.publishStatus}</span>}
            </div>
            <fieldset disabled={locked} className="space-y-4">
              <div>
                <div className="flex justify-between"><label className="label">Caption</label><span className="text-[11px] text-slate-400">{caption.length}/2200</span></div>
                <textarea className="input min-h-[180px] leading-relaxed" value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={2200} />
              </div>
              <div>
                <label className="label">Call to action</label>
                <input className="input" value={cta} onChange={(e) => setCta(e.target.value)} maxLength={200} />
              </div>
              <div>
                <div className="flex justify-between"><label className="label">Hashtags</label><span className="text-[11px] text-slate-400">{parseTags(tags).length}/30</span></div>
                <input className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="#coffee #bengaluru" />
              </div>
              <div>
                <label className="label">Image idea</label>
                <input className="input" value={imageIdea} onChange={(e) => setImageIdea(e.target.value)} maxLength={500} />
              </div>
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" onClick={saveEdit} disabled={!dirty || !!busy}>
                  {busy === 'save' ? <Spinner /> : <Save className="h-4 w-4" />} Save edit
                </button>
                {dirty && (
                  <button className="btn-ghost" onClick={() => { setCaption(post.caption); setTags(post.hashtags.map((h) => `#${h}`).join(' ')); setCta(post.cta); setImageIdea(post.imageIdea ?? ''); }}>
                    <RotateCcw className="h-4 w-4" /> Discard
                  </button>
                )}
              </div>
            </fieldset>
          </div>

          {!locked && (
            <div className="card p-5">
              <h2 className="mb-1 flex items-center gap-2 font-bold text-slate-900"><Bot className="h-4 w-4 text-brand-600" /> Regenerate with AI</h2>
              <p className="mb-3 text-xs text-slate-500">Optional feedback steers the next version. Every version is kept in history.</p>
              <div className="flex gap-2">
                <input className="input" value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="e.g. shorter, more emojis, mention free Wi-Fi" maxLength={500} />
                <button className="btn-secondary shrink-0" onClick={regenerate} disabled={!!busy}>
                  {busy === 'regen' ? <Spinner /> : <RefreshCw className="h-4 w-4" />} Regenerate
                </button>
              </div>
            </div>
          )}

          <ValidationPanel report={post.validation} aiMeta={post.aiMeta} stale={dirty} />
        </div>

        {/* ---------- preview ---------- */}
        <div className="xl:col-span-4">
          <div className="sticky top-6">
            <div className="mb-3 flex gap-1 rounded-xl bg-slate-100 p-1">
              {post.platforms.map((p) => (
                <button key={p} onClick={() => setPreviewTab(p)}
                  className={cx('flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold capitalize',
                    previewTab === p ? 'bg-white shadow-sm' : 'text-slate-500')}>
                  <PlatformIcon platform={p} className="h-3.5 w-3.5" /> {p}
                </button>
              ))}
            </div>
            <PostPreview platform={previewTab} {...previewProps} />
            {post.aiMeta?.model && (
              <div className="mt-3 rounded-xl bg-white px-3 py-2 text-[11px] text-slate-500 ring-1 ring-slate-200">
                <span className={cx('font-semibold', post.aiMeta.isMock ? 'text-amber-600' : 'text-slate-700')}>
                  {post.aiMeta.isMock ? 'MOCK AI' : `${post.aiMeta.provider} · ${post.aiMeta.model}`}
                </span>
                {post.aiMeta.totalMs != null && <> · {(post.aiMeta.totalMs / 1000).toFixed(1)}s</>}
                {!!post.aiMeta.inputTokens && <> · {post.aiMeta.inputTokens + (post.aiMeta.outputTokens ?? 0)} tokens</>}
                {post.aiMeta.trace && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {post.aiMeta.trace.map((t, i) => (
                      <span key={i} className="rounded bg-slate-100 px-1.5 py-0.5" title={t.note}>{t.node} {t.ms}ms</span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ---------- approval & publishing ---------- */}
        <div className="space-y-6 xl:col-span-3">
          <div className="card p-5">
            <h2 className="mb-1 font-bold text-slate-900">Approval</h2>
            {isApproved ? (
              <p className="mb-3 flex items-center gap-1.5 text-sm text-teal-700"><CheckCircle2 className="h-4 w-4" /> v{post.version} approved {timeAgo(post.approvedAt)}</p>
            ) : (
              <p className="mb-3 text-xs text-slate-500">Publishing unlocks only after you explicitly approve this exact version.</p>
            )}
            {dirty && <p className="mb-3 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">Save or discard your edits before approving.</p>}
            {blocked && !isApproved && (
              <div className="mb-3 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">
                Approval blocked by {blocked.length} unsupported claim(s). Fix them in the editor, or add the fact to the business profile.
              </div>
            )}
            {!locked && (
              <div className="grid grid-cols-2 gap-2">
                <button className="btn-success" onClick={approve} disabled={isApproved || dirty || !!busy || errors.length > 0}
                  title={errors.length ? 'Resolve blocking validation issues first' : ''}>
                  {busy === 'approve' ? <Spinner /> : <ThumbsUp className="h-4 w-4" />} Approve
                </button>
                <button className="btn-danger" onClick={() => setRejectOpen(true)} disabled={!!busy || post.approvalStatus === 'rejected'}>
                  <ThumbsDown className="h-4 w-4" /> Reject
                </button>
              </div>
            )}
          </div>

          <div className={cx('card p-5', !isApproved && 'opacity-60')}>
            <h2 className="mb-3 font-bold text-slate-900">Publish</h2>
            {!isApproved ? (
              <p className="flex items-center gap-1.5 text-xs text-slate-500"><Lock className="h-3.5 w-3.5" /> Waiting for approval</p>
            ) : post.publishStatus === 'published' ? (
              <p className="flex items-center gap-1.5 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Published {timeAgo(post.publishedAt)}</p>
            ) : (
              <div className="space-y-3">
                {post.publishStatus !== 'processing' && post.publishStatus !== 'queued' && post.publishStatus !== 'failed' && (
                  <>
                    <button className="btn-primary w-full" onClick={() => publish('now')} disabled={!!busy}>
                      {busy === 'now' ? <Spinner /> : <Send className="h-4 w-4" />} Publish now
                    </button>
                    <div className="flex gap-2">
                      <input type="datetime-local" className="input" value={scheduleAt} min={toLocalInput(new Date())} onChange={(e) => setScheduleAt(e.target.value)} />
                      <button className="btn-secondary shrink-0" onClick={() => publish('schedule')} disabled={!!busy} title="Schedule">
                        {busy === 'schedule' ? <Spinner /> : <CalendarClock className="h-4 w-4" />}
                      </button>
                    </div>
                  </>
                )}
                {post.publishStatus === 'scheduled' && (
                  <button className="btn-ghost w-full text-rose-600" onClick={cancelSchedule} disabled={!!busy}>
                    <Ban className="h-4 w-4" /> Cancel schedule ({fmtDate(post.scheduledAt)})
                  </button>
                )}
              </div>
            )}

            {data.jobs.length > 0 && (
              <ul className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                {data.jobs.map((j) => (
                  <li key={j.id} className="rounded-xl border border-slate-100 p-3">
                    <div className="flex items-center gap-2">
                      <PlatformIcon platform={j.platform} />
                      <span className="text-sm font-semibold capitalize">{j.platform}</span>
                      <span className="ml-auto"><StatusBadge status={j.status} /></span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      attempt {j.attempts}/{j.maxAttempts}
                      {j.status === 'scheduled' && j.scheduledFor && <> · runs {timeAgo(j.scheduledFor)}</>}
                      {j.status === 'queued' && j.nextRetryAt && <> · auto-retry {timeAgo(j.nextRetryAt)}</>}
                      {j.externalPostId && <> · id <code>{j.externalPostId}</code></>}
                    </p>
                    {j.lastError && <p className="mt-1 text-[11px] text-rose-600">{j.lastError}</p>}
                    <div className="mt-2 flex gap-2">
                      <Link to={`/jobs?open=${j.id}`} className="text-[11px] font-semibold text-brand-600">Job details</Link>
                      {j.status === 'failed' && (
                        <button className="ml-auto text-[11px] font-semibold text-brand-600" onClick={() => retry(j.id)} disabled={!!busy}>
                          {busy === `retry-${j.id}` ? 'Retrying…' : 'Retry now'}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* ---------- history ---------- */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="card p-5">
          <h2 className="mb-4 flex items-center gap-2 font-bold text-slate-900"><History className="h-4 w-4" /> Draft versions</h2>
          <ul className="space-y-3">
            {data.versions.map((v) => (
              <li key={v.version} className="rounded-xl border border-slate-100 p-3">
                <div className="mb-1.5 flex items-center gap-2 text-xs">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold">v{v.version}</span>
                  <span className="text-slate-500">{v.source.replace('_', ' ')}</span>
                  {v.version === post.approvedVersion && isApproved && <StatusBadge status="approved" />}
                  {v.validation?.passed === false && <span className="text-rose-600">✕ blocked claims</span>}
                  <span className="ml-auto text-slate-400">{timeAgo(v.createdAt)}</span>
                </div>
                <p className="line-clamp-2 text-sm text-slate-600">{v.caption}</p>
                {v.version !== post.version && !locked && (
                  <button className="mt-1.5 text-xs font-semibold text-brand-600" onClick={() => loadVersion(v)}>Load into editor</button>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="card p-5">
          <h2 className="mb-4 flex items-center gap-2 font-bold text-slate-900"><Clock className="h-4 w-4" /> Approval & activity history</h2>
          <ol className="relative space-y-4 border-l border-slate-200 pl-5">
            {data.events.map((e) => (
              <li key={e.id} className="relative">
                <span className={cx('absolute -left-[26px] top-1 h-3 w-3 rounded-full ring-4 ring-white', EVENT_COLOR[e.action] ?? 'bg-slate-300')} />
                <p className="text-sm">
                  <b className="capitalize text-slate-800">{e.action.replace('_', ' ')}</b>
                  {e.version != null && <span className="text-slate-400"> · v{e.version}</span>}
                  {e.actorName && <span className="text-slate-500"> by {e.actorName}</span>}
                </p>
                {e.comment && <p className="text-xs text-slate-500">{e.comment}</p>}
                <p className="text-[11px] text-slate-400">{fmtDate(e.createdAt)}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <Modal open={rejectOpen} onClose={() => setRejectOpen(false)} title="Reject this version">
        <label className="label">Reason (shared in the history)</label>
        <textarea className="input min-h-[90px]" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Too salesy, and we don't want to mention prices" />
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setRejectOpen(false)}>Cancel</button>
          <button className="btn-danger" onClick={reject} disabled={reason.trim().length < 3 || !!busy}>
            {busy === 'reject' ? <Spinner /> : <XCircle className="h-4 w-4" />} Reject
          </button>
        </div>
      </Modal>
    </div>
  );
}

const EVENT_COLOR: Record<string, string> = {
  generated: 'bg-brand-500',
  regenerated: 'bg-brand-400',
  edited: 'bg-slate-400',
  approved: 'bg-teal-500',
  rejected: 'bg-rose-500',
  publish_requested: 'bg-sky-500',
  scheduled: 'bg-violet-500',
  schedule_cancelled: 'bg-slate-400',
  published: 'bg-emerald-500',
  failed: 'bg-rose-500',
  retried: 'bg-amber-500',
};
