import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bot, Building2, Check, PenLine, ShieldCheck, Sparkles, Wand2 } from 'lucide-react';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { cx } from '../lib/format';
import type { Business, Platform, Post } from '../lib/types';
import { ErrorBox, PageHeader, PlatformIcon, Spinner, useToast } from '../components/ui';

const TONES = ['friendly', 'professional', 'playful', 'inspirational', 'witty', 'urgent', 'luxury', 'educational'];
const STEPS = [
  { icon: PenLine, label: 'Drafting caption, hashtags & CTA' },
  { icon: ShieldCheck, label: 'Checking every claim against verified facts' },
  { icon: Wand2, label: 'Self-correcting unsupported claims' },
];

export function Studio() {
  const nav = useNavigate();
  const toast = useToast();
  const { data } = useApi<{ businesses: Business[] }>('/businesses');
  const businesses = data?.businesses ?? [];
  const [businessId, setBusinessId] = useState('');
  const [topic, setTopic] = useState('');
  const [audience, setAudience] = useState('');
  const [tone, setTone] = useState('friendly');
  const [platforms, setPlatforms] = useState<Platform[]>(['facebook', 'instagram']);
  const [extra, setExtra] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!businessId && businesses[0]) setBusinessId(businesses[0].id);
  }, [businesses, businessId]);

  useEffect(() => {
    if (!busy) return;
    setStep(0);
    const t = setInterval(() => setStep((s) => Math.min(s + 1, STEPS.length - 1)), 2200);
    return () => clearInterval(t);
  }, [busy]);

  const selected = businesses.find((b) => b.id === businessId);
  const toggle = (p: Platform) => setPlatforms((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!platforms.length) return setErr('Pick at least one platform');
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ post: Post }>('/posts/generate', {
        body: { businessId, topic, audience, tone, platforms, extraInstructions: extra || null },
      });
      toast('success', 'Draft ready — review it before approving.');
      nav(`/posts/${r.post.id}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const examples = [
    { topic: 'Weekend cold brew offer', audience: 'College students and young professionals nearby' },
    { topic: 'Morning croissant ritual', audience: 'Remote workers looking for a cosy place to work' },
  ];

  return (
    <div>
      <PageHeader title="Create with AI" subtitle="Describe the post — the AI drafts it, fact-checks it, and hands it to you for approval." />
      <div className="grid gap-6 lg:grid-cols-5">
        <form onSubmit={submit} className="card space-y-5 p-6 lg:col-span-3">
          <div>
            <div className="flex items-center justify-between">
              <label className="label">Business</label>
              <Link to="/businesses" className="mb-1.5 text-xs font-semibold text-brand-600">Manage profiles</Link>
            </div>
            {businesses.length === 0 ? (
              <Link to="/businesses" className="btn-secondary w-full"><Building2 className="h-4 w-4" /> Add a business profile first</Link>
            ) : (
              <select className="input" value={businessId} onChange={(e) => setBusinessId(e.target.value)}>
                {businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}
          </div>
          <div>
            <label className="label">Content topic</label>
            <input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Weekend cold brew offer" required minLength={3} maxLength={300} />
          </div>
          <div>
            <label className="label">Target audience</label>
            <input className="input" value={audience} onChange={(e) => setAudience(e.target.value)} placeholder="e.g. College students in Indiranagar" required minLength={2} maxLength={200} />
          </div>
          <div>
            <label className="label">Tone</label>
            <div className="flex flex-wrap gap-2">
              {TONES.map((t) => (
                <button type="button" key={t} onClick={() => setTone(t)}
                  className={cx('rounded-full border px-3 py-1.5 text-xs font-semibold capitalize transition',
                    tone === t ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300')}>
                  {t}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="label">Platforms</label>
            <div className="grid grid-cols-2 gap-3">
              {(['facebook', 'instagram'] as Platform[]).map((p) => (
                <button type="button" key={p} onClick={() => toggle(p)}
                  className={cx('flex items-center gap-3 rounded-xl border-2 px-4 py-3 text-left text-sm font-semibold capitalize transition',
                    platforms.includes(p) ? 'border-brand-500 bg-brand-50/50' : 'border-slate-200 text-slate-500')}>
                  <PlatformIcon platform={p} className="h-5 w-5" /> {p}
                  {platforms.includes(p) && <Check className="ml-auto h-4 w-4 text-brand-600" />}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="label">Extra instructions <span className="normal-case text-slate-400">(optional)</span></label>
            <textarea className="input min-h-[70px]" value={extra} onChange={(e) => setExtra(e.target.value)} maxLength={500}
              placeholder="e.g. Mention our Indiranagar location, keep it under 80 words" />
          </div>
          {err && <ErrorBox message={err} />}
          <button className="btn-primary w-full py-3 text-base" disabled={busy || !businessId}>
            {busy ? <Spinner /> : <Sparkles className="h-4 w-4" />} {busy ? 'Working…' : 'Generate post'}
          </button>
          {!busy && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              Try:
              {examples.map((x) => (
                <button type="button" key={x.topic} className="rounded-full bg-slate-100 px-2.5 py-1 hover:bg-slate-200"
                  onClick={() => { setTopic(x.topic); setAudience(x.audience); }}>
                  {x.topic}
                </button>
              ))}
            </div>
          )}
        </form>

        <div className="space-y-6 lg:col-span-2">
          {busy ? (
            <div className="card p-6">
              <p className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900"><Bot className="h-4 w-4 text-brand-600" /> AI pipeline running</p>
              <ol className="space-y-3">
                {STEPS.map((s, i) => (
                  <li key={s.label} className={cx('flex items-center gap-3 text-sm transition', i <= step ? 'text-slate-800' : 'text-slate-300')}>
                    <span className={cx('grid h-7 w-7 place-items-center rounded-lg', i < step ? 'bg-emerald-100 text-emerald-600' : i === step ? 'bg-brand-100 text-brand-600' : 'bg-slate-100')}>
                      {i < step ? <Check className="h-4 w-4" /> : i === step ? <Spinner /> : <s.icon className="h-4 w-4" />}
                    </span>
                    {s.label}
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <div className="card p-6">
              <p className="mb-3 text-sm font-bold text-slate-900">How it works</p>
              <ol className="space-y-2.5 text-sm text-slate-600">
                <li><b className="text-slate-800">1. Generate</b> — a LangGraph pipeline drafts the caption, hashtags, CTA and an image idea.</li>
                <li><b className="text-slate-800">2. Validate</b> — a rules engine + AI fact-check flag any claim not in your verified facts; the AI revises itself.</li>
                <li><b className="text-slate-800">3. Approve</b> — nothing publishes until a human approves that exact version.</li>
                <li><b className="text-slate-800">4. Publish</b> — now or scheduled, via a Redis/BullMQ queue with retries.</li>
              </ol>
            </div>
          )}
          {selected && (
            <div className="card p-6">
              <p className="mb-1 text-sm font-bold text-slate-900">Verified facts for {selected.name}</p>
              <p className="mb-3 text-xs text-slate-500">The AI may only state these. Anything else gets flagged.</p>
              {selected.verifiedFacts.length ? (
                <ul className="space-y-1.5 text-sm text-slate-700">
                  {selected.verifiedFacts.map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />{f}</li>)}
                </ul>
              ) : (
                <p className="text-sm text-amber-700">No verified facts yet — the AI will avoid specific claims. <Link className="font-semibold underline" to="/businesses">Add some</Link></p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
