import { useState } from 'react';
import { Building2, Check, Pencil, Plus, ShieldCheck, X } from 'lucide-react';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import type { Business } from '../lib/types';
import { EmptyState, ErrorBox, PageHeader, Spinner, useToast } from '../components/ui';

type Draft = { name: string; industry: string; description: string; website: string; facts: string };
const empty: Draft = { name: '', industry: '', description: '', website: '', facts: '' };

export function Businesses() {
  const toast = useToast();
  const { data, error, reload } = useApi<{ businesses: Business[] }>('/businesses');
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<Draft>(empty);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const start = (b?: Business) => {
    setErr(null);
    setEditing(b ? b.id : 'new');
    setForm(b ? { name: b.name, industry: b.industry, description: b.description, website: b.website ?? '', facts: b.verifiedFacts.join('\n') } : empty);
  };

  const save = async () => {
    setBusy(true);
    setErr(null);
    const body = {
      name: form.name,
      industry: form.industry,
      description: form.description,
      website: form.website || null,
      verifiedFacts: form.facts.split('\n').map((f) => f.trim()).filter(Boolean),
    };
    try {
      if (editing === 'new') await api('/businesses', { body });
      else await api(`/businesses/${editing}`, { method: 'PUT', body });
      toast('success', 'Business profile saved');
      setEditing(null);
      await reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const set = (k: keyof Draft) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div>
      <PageHeader
        title="Business Profiles"
        subtitle="The verified facts here are the single source of truth for claim validation."
        actions={<button className="btn-primary" onClick={() => start()}><Plus className="h-4 w-4" /> Add business</button>}
      />
      {error && <ErrorBox message={error} />}
      <div className="grid gap-6 lg:grid-cols-2">
        {editing && (
          <div className="card space-y-4 p-6 lg:col-span-2">
            <h2 className="font-bold text-slate-900">{editing === 'new' ? 'New business' : 'Edit business'}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className="label">Name</label><input className="input" value={form.name} onChange={set('name')} /></div>
              <div><label className="label">Industry</label><input className="input" value={form.industry} onChange={set('industry')} /></div>
              <div className="sm:col-span-2"><label className="label">Description</label><textarea className="input min-h-[70px]" value={form.description} onChange={set('description')} /></div>
              <div className="sm:col-span-2"><label className="label">Website</label><input className="input" value={form.website} onChange={set('website')} placeholder="https://" /></div>
              <div className="sm:col-span-2">
                <label className="label">Verified facts — one per line</label>
                <textarea className="input min-h-[140px] font-mono text-[13px]" value={form.facts} onChange={set('facts')}
                  placeholder={'Open daily 7 AM to 10 PM\nFree delivery on orders above ₹499\nEstablished in 2018'} />
                <p className="mt-1.5 text-xs text-slate-500">Prices, discounts, numbers, awards and comparisons are only allowed in posts if they are listed here.</p>
              </div>
            </div>
            {err && <ErrorBox message={err} />}
            <div className="flex gap-2">
              <button className="btn-primary" onClick={save} disabled={busy}>{busy ? <Spinner /> : <Check className="h-4 w-4" />} Save</button>
              <button className="btn-ghost" onClick={() => setEditing(null)}><X className="h-4 w-4" /> Cancel</button>
            </div>
          </div>
        )}
        {data && data.businesses.length === 0 && !editing && (
          <div className="card lg:col-span-2"><EmptyState icon={<Building2 className="h-5 w-5" />} title="No business profiles yet">Add one to start generating content.</EmptyState></div>
        )}
        {data?.businesses.map((b) => (
          <div key={b.id} className="card p-6">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">{b.name}</h3>
                <p className="text-sm text-slate-500">{b.industry}</p>
              </div>
              <button className="btn-ghost" onClick={() => start(b)}><Pencil className="h-4 w-4" /> Edit</button>
            </div>
            <p className="mb-4 text-sm text-slate-600">{b.description}</p>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><ShieldCheck className="h-3.5 w-3.5" /> {b.verifiedFacts.length} verified facts</p>
            <ul className="space-y-1 text-sm text-slate-700">
              {b.verifiedFacts.map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />{f}</li>)}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
