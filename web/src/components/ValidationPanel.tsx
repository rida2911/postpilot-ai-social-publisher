import { AlertOctagon, AlertTriangle, Bot, ShieldCheck, Wand2 } from 'lucide-react';
import type { AiMeta, ValidationReport } from '../lib/types';
import { cx } from '../lib/format';

export function ValidationPanel({ report, aiMeta, stale }: { report: ValidationReport; aiMeta?: AiMeta; stale?: boolean }) {
  const errors = report.issues?.filter((i) => i.severity === 'error') ?? [];
  const warnings = report.issues?.filter((i) => i.severity === 'warning') ?? [];
  const fixed = aiMeta?.autoFixedIssues ?? [];
  return (
    <div className="card p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <ShieldCheck className="h-4 w-4 text-brand-600" /> Claim validation
        </h3>
        <span
          className={cx(
            'rounded-full px-2 py-0.5 text-[11px] font-bold',
            stale ? 'bg-slate-100 text-slate-500' : errors.length ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700',
          )}
        >
          {stale ? 'Unsaved edits' : errors.length ? `${errors.length} blocking` : 'Passed'}
        </span>
      </div>
      {errors.length === 0 && warnings.length === 0 && (
        <p className="text-sm text-slate-500">No unsupported business claims found. Every factual statement is backed by the verified facts.</p>
      )}
      <ul className="space-y-2">
        {errors.map((i, k) => (
          <li key={`e${k}`} className="flex gap-2 rounded-xl bg-rose-50 px-3 py-2 text-[13px] text-rose-800">
            <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {i.message}
              {i.source === 'ai' && <Source />}
            </span>
          </li>
        ))}
        {warnings.map((i, k) => (
          <li key={`w${k}`} className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-[13px] text-amber-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {i.message}
              {i.source === 'ai' && <Source />}
            </span>
          </li>
        ))}
      </ul>
      {fixed.length > 0 && (
        <div className="mt-3 rounded-xl border border-dashed border-brand-200 bg-brand-50/50 px-3 py-2 text-[12px] text-brand-700">
          <p className="mb-1 flex items-center gap-1.5 font-semibold">
            <Wand2 className="h-3.5 w-3.5" /> AI self-corrected {fixed.length} claim(s) before showing you this draft
          </p>
          <ul className="list-inside list-disc text-brand-700/80">
            {fixed.slice(0, 4).map((f, k) => (
              <li key={k}>{f.excerpt ? `“${f.excerpt}”` : f.message}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 text-[11px] text-slate-400">
        Rules engine ✓ · AI fact-check: {report.aiFactCheck === 'done' ? '✓' : report.aiFactCheck}
      </p>
    </div>
  );
}

const Source = () => (
  <span className="ml-1.5 inline-flex items-center gap-0.5 rounded bg-white/70 px-1 text-[10px] font-semibold uppercase">
    <Bot className="h-3 w-3" /> AI
  </span>
);
