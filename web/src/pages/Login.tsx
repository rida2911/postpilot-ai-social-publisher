import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { CalendarClock, RefreshCw, Send, ShieldCheck, Sparkles } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { ErrorBox, Spinner } from '../components/ui';

export function Login() {
  const { user, login, register, config } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState(config?.demo.email ?? 'demo@postpilot.app');
  const [password, setPassword] = useState('Demo@1234');
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      if (mode === 'login') await login(email, password);
      else await register(name, email, password);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-ink p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-brand-600/30 blur-3xl" />
        <div className="absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-fuchsia-600/20 blur-3xl" />
        <div className="relative flex items-center gap-2.5">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-brand-600">
            <Send className="h-5 w-5" />
          </div>
          <span className="text-xl font-extrabold">PostPilot</span>
        </div>
        <div className="relative max-w-md">
          <h1 className="text-4xl font-extrabold leading-tight tracking-tight">
            On-brand posts, written by AI.
            <br />
            <span className="text-brand-500">Published only when you say so.</span>
          </h1>
          <ul className="mt-8 space-y-4 text-sm text-slate-300">
            <li className="flex gap-3"><Sparkles className="h-5 w-5 text-brand-500" /> Captions, hashtags and CTAs from your business details</li>
            <li className="flex gap-3"><ShieldCheck className="h-5 w-5 text-brand-500" /> Every claim checked against your verified facts</li>
            <li className="flex gap-3"><CalendarClock className="h-5 w-5 text-brand-500" /> Approve, schedule and publish to Facebook & Instagram</li>
            <li className="flex gap-3"><RefreshCw className="h-5 w-5 text-brand-500" /> Background queue with retries and zero duplicate posts</li>
          </ul>
        </div>
        <p className="relative text-xs text-slate-500">Built as a technical assessment · React · Node.js · PostgreSQL · Redis/BullMQ · LangGraph</p>
      </div>

      <div className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-4">
          <div>
            <h2 className="text-2xl font-extrabold text-slate-900">{mode === 'login' ? 'Welcome back' : 'Create an account'}</h2>
            <p className="mt-1 text-sm text-slate-500">
              {mode === 'login' ? 'Demo credentials are pre-filled — just sign in.' : 'It takes ten seconds.'}
            </p>
          </div>
          {mode === 'register' && (
            <div>
              <label className="label">Name</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
            </div>
          )}
          <div>
            <label className="label">Email</label>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div>
            <label className="label">Password</label>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          {err && <ErrorBox message={err} />}
          <button className="btn-primary w-full py-2.5" disabled={busy}>
            {busy && <Spinner />} {mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
          <p className="text-center text-sm text-slate-500">
            {mode === 'login' ? 'New here?' : 'Already have an account?'}{' '}
            <button
              type="button"
              className="font-semibold text-brand-600"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setErr(null);
                if (mode === 'login') {
                  setEmail('');
                  setPassword('');
                }
              }}
            >
              {mode === 'login' ? 'Create an account' : 'Sign in'}
            </button>
          </p>
        </form>
      </div>
    </div>
  );
}
