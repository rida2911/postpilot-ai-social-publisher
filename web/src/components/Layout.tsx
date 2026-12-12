import { NavLink, Outlet } from 'react-router-dom';
import { Activity, Building2, FileText, LayoutDashboard, LogOut, Newspaper, Send, Sparkles } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { cx } from '../lib/format';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/studio', label: 'Create with AI', icon: Sparkles },
  { to: '/posts', label: 'Posts & Approvals', icon: FileText },
  { to: '/jobs', label: 'Publishing Jobs', icon: Activity },
  { to: '/businesses', label: 'Business Profiles', icon: Building2 },
  { to: '/mock-feed', label: 'Mock Feed', icon: Newspaper },
];

export function Layout() {
  const { user, config, logout } = useAuth();
  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col bg-ink px-4 py-5 text-slate-300 md:flex">
        <div className="mb-8 flex items-center gap-2.5 px-2">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-brand-600 text-white shadow-lg shadow-brand-600/40">
            <Send className="h-4 w-4" />
          </div>
          <div>
            <p className="text-base font-extrabold tracking-tight text-white">PostPilot</p>
            <p className="text-[11px] text-slate-400">AI content & publishing</p>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-1">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cx(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                  isActive ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white',
                )
              }
            >
              <Icon className="h-4 w-4" />
              {label}
            </NavLink>
          ))}
        </nav>
        {config && (
          <div className="mb-4 space-y-2 rounded-xl bg-white/5 p-3 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">AI model</span>
              <span className={cx('font-semibold', config.ai.isMock ? 'text-amber-300' : 'text-emerald-300')}>
                {config.ai.isMock ? 'MOCK' : config.ai.provider}
              </span>
            </div>
            {!config.ai.isMock && <p className="truncate text-slate-300">{config.ai.model}</p>}
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Publisher</span>
              <span className={cx('font-semibold', config.publishProvider === 'mock' ? 'text-amber-300' : 'text-emerald-300')}>
                {config.publishProvider === 'mock' ? 'MOCK provider' : 'Meta Graph API'}
              </span>
            </div>
          </div>
        )}
        <div className="flex items-center gap-3 border-t border-white/10 px-2 pt-4">
          <div className="grid h-8 w-8 place-items-center rounded-full bg-brand-500/30 text-xs font-bold text-white">
            {user?.name?.[0] ?? '?'}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-white">{user?.name}</p>
            <p className="truncate text-[11px] text-slate-400">{user?.email}</p>
          </div>
          <button onClick={logout} title="Log out" className="rounded-lg p-1.5 hover:bg-white/10">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* mobile nav */}
        <div className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 md:hidden">
          {NAV.map(({ to, label, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cx('whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold', isActive ? 'bg-brand-600 text-white' : 'text-slate-600')
              }
            >
              {label}
            </NavLink>
          ))}
        </div>
        {config?.ai.isMock && (
          <div className="border-b border-amber-200 bg-amber-50 px-6 py-2 text-xs text-amber-800">
            <b>Demo mode:</b> no AI key is configured, so captions come from a labelled template mock. Set <code>GEMINI_API_KEY</code> or{' '}
            <code>OPENAI_API_KEY</code> to use the real model.
          </div>
        )}
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 md:px-8 md:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
