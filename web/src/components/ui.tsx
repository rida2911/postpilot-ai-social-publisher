import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { cx } from '../lib/format';
import type { JobStatus, Platform } from '../lib/types';

const STATUS_STYLES: Record<string, { cls: string; label: string; dot: string }> = {
  draft: { cls: 'bg-slate-100 text-slate-700', dot: 'bg-slate-400', label: 'Draft · needs review' },
  approved: { cls: 'bg-teal-50 text-teal-700', dot: 'bg-teal-500', label: 'Approved' },
  rejected: { cls: 'bg-rose-50 text-rose-700', dot: 'bg-rose-500', label: 'Rejected' },
  queued: { cls: 'bg-sky-50 text-sky-700', dot: 'bg-sky-500', label: 'Queued' },
  scheduled: { cls: 'bg-violet-50 text-violet-700', dot: 'bg-violet-500', label: 'Scheduled' },
  processing: { cls: 'bg-amber-50 text-amber-700', dot: 'bg-amber-500 animate-pulse', label: 'Processing' },
  published: { cls: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500', label: 'Published' },
  failed: { cls: 'bg-rose-50 text-rose-700', dot: 'bg-rose-500', label: 'Failed' },
  cancelled: { cls: 'bg-slate-100 text-slate-500 line-through', dot: 'bg-slate-300', label: 'Cancelled' },
};

export function StatusBadge({ status, label }: { status: JobStatus | string; label?: string }) {
  const s = STATUS_STYLES[status] ?? STATUS_STYLES.draft;
  return (
    <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold', s.cls)}>
      <span className={cx('h-1.5 w-1.5 rounded-full', s.dot)} />
      {label ?? s.label}
    </span>
  );
}

/** One badge that tells the user where a post is in its lifecycle. */
export function PostStatus({ approvalStatus, publishStatus }: { approvalStatus: string; publishStatus: string | null }) {
  return <StatusBadge status={publishStatus ?? approvalStatus} />;
}

export function PlatformIcon({ platform, className = 'h-4 w-4' }: { platform: Platform; className?: string }) {
  // simple generic glyphs (lucide dropped brand icons)
  return platform === 'facebook' ? (
    <svg viewBox="0 0 24 24" className={cx(className, 'shrink-0')} aria-label="Facebook">
      <circle cx="12" cy="12" r="11" fill="#1877F2" />
      <path d="M13.2 19v-6h2l.3-2.4h-2.3V9.2c0-.7.2-1.1 1.2-1.1h1.2V6c-.2 0-1-.1-1.8-.1-1.8 0-3 1.1-3 3.1v1.6H9V13h2v6h2.2Z" fill="#fff" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" className={cx(className, 'shrink-0')} aria-label="Instagram">
      <defs>
        <linearGradient id="igg" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#F58529" /><stop offset=".5" stopColor="#DD2A7B" /><stop offset="1" stopColor="#8134AF" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="22" height="22" rx="6.5" fill="url(#igg)" />
      <rect x="6" y="6" width="12" height="12" rx="3.8" fill="none" stroke="#fff" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="2.9" fill="none" stroke="#fff" strokeWidth="1.8" />
      <circle cx="16.2" cy="7.8" r="1" fill="#fff" />
    </svg>
  );
}

export function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return <Loader2 className={cx(className, 'animate-spin')} />;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 rounded-2xl bg-brand-50 p-3 text-brand-600">{icon}</div>
      <p className="font-semibold text-slate-800">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

/* ---------------- toasts ---------------- */
type Toast = { id: number; kind: 'success' | 'error' | 'info'; text: string };
const ToastCtx = createContext<(kind: Toast['kind'], text: string) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cx(
              'pointer-events-auto flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm shadow-lg',
              t.kind === 'success' && 'border-emerald-200 bg-white text-emerald-800',
              t.kind === 'error' && 'border-rose-200 bg-white text-rose-700',
              t.kind === 'info' && 'border-slate-200 bg-white text-slate-700',
            )}
          >
            {t.kind === 'success' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : t.kind === 'error' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <Info className="mt-0.5 h-4 w-4 shrink-0" />}
            <span className="flex-1">{t.text}</span>
            <button onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))} className="text-slate-400 hover:text-slate-600">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="card w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-900">{title}</h3>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
