'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/player/auth';
import { startSync, stopSync } from '@/player/sync';

export function AuthGate({ children }: { children: React.ReactNode }) {
  const { status, error, needsCode, keycloak, refresh, submit } = useAuth();
  const [code, setCode] = useState('');
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const sso = new URLSearchParams(location.search).get('sso');
    if (!sso) return;
    useAuth.setState({ error: sso === 'failed' ? 'Single sign-on did not work. Try again.' : sso });
    history.replaceState(null, '', location.pathname);
  }, []);

  useEffect(() => {
    if (status === 'ready') startSync();
    else stopSync();
  }, [status]);

  if (status === 'ready') return <>{children}</>;
  if (status === 'loading')
    return (
      <div className="gate" role="status" aria-label="Loading LoMu">
        <div className="sk">
          <div className="skeleton" style={{ height: 24, width: 90 }} />
          <div className="skeleton" style={{ height: 32, width: '70%', marginTop: 14 }} />
          <div className="skeleton" style={{ height: 36 }} />
          <div className="skeleton" style={{ height: 36 }} />
          <div className="skeleton" style={{ height: 36 }} />
        </div>
        <style jsx>{`
          .gate { position: fixed; inset: 0; display: grid; place-items: center; background: var(--bg); padding: 24px; z-index: 100; }
          .sk { width: min(360px, 100%); display: flex; flex-direction: column; gap: 10px; padding: 24px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); }
        `}</style>
      </div>
    );
  const mode = status === 'setup' ? 'setup' : 'login';
  return (
    <div className="gate">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await submit(mode, u, p, code);
          setBusy(false);
        }}
      >
        <div className="mk"><span className="mark" /><b>LoMu</b></div>
        <h1>{mode === 'setup' ? 'Create your account' : 'Welcome back'}</h1>
        {mode === 'setup' && <p>One account for you. It syncs this browser and your phone.</p>}
        <label htmlFor="gate-user">Username</label>
        <input id="gate-user" autoFocus maxLength={64} name="username" spellCheck={false} autoComplete="username" value={u} onChange={(e) => setU(e.target.value)} />
        <label htmlFor="gate-pass">Password</label>
        <input
          id="gate-pass"
          type="password"
          maxLength={mode === 'setup' ? 200 : 1000}
          name="password"
          autoComplete={mode === 'setup' ? 'new-password' : 'current-password'}
          aria-describedby={mode === 'setup' ? 'gate-pass-rule' : undefined}
          value={p}
          onChange={(e) => setP(e.target.value)}
        />
        {mode === 'setup' && <span id="gate-pass-rule" className="rule">At least 8 characters.</span>}
        {mode === 'setup' && needsCode && (
          <>
            <label htmlFor="gate-code">Setup code</label>
            <input id="gate-code" maxLength={200} name="setup-code" spellCheck={false} autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
            <span className="rule">It is in the server config or its log.</span>
          </>
        )}
        {error && <div className="err" role="alert">{error}</div>}
        <button disabled={busy || !u || !p}>{busy ? (mode === 'setup' ? 'Creating account…' : 'Signing in…') : mode === 'setup' ? 'Create account' : 'Sign in'}</button>
        {mode === 'login' && keycloak && (
          <>
            <div className="or"><span>or</span></div>
            <a className="sso" href="/api/auth/keycloak/start">Sign in with {keycloak}</a>
          </>
        )}
        <p className="legal-line">By continuing you agree to the <Link href="/terms">Terms</Link> and <Link href="/privacy">Privacy</Link> pages.</p>
      </form>
      <style jsx>{`
        .gate { position: fixed; inset: 0; display: grid; place-items: center; background: var(--bg); padding: 24px; z-index: 100; }
        form { width: min(360px, 100%); display: flex; flex-direction: column; gap: 8px; padding: 24px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); box-shadow: var(--lift-hi); }
        .mk { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
        .mark { width: 24px; height: 24px; border-radius: var(--r-sm); background: var(--signal); }
        .mk b { font-family: var(--font-display); font-size: 1.5rem; font-weight: 400; letter-spacing: -.02em; line-height: 1; color: var(--ink); }
        h1 { font-size: 1.75rem; font-weight: 400; line-height: 1.1; margin: 0; letter-spacing: -.02em; }
        p { color: var(--muted); margin: 0 0 8px; }
        label { font-size: .8125rem; font-weight: 500; color: var(--muted); margin-top: 6px; }
        .rule { font-size: .75rem; color: var(--muted); }
        input { height: 36px; padding: 0 12px; border-radius: var(--r-sm); font-size: 13px; border: 1px solid var(--border-2); background: var(--surface); color: var(--text); font: inherit; transition: border-color .2s, box-shadow .2s; }
        input:focus-visible { outline: 2px solid var(--ink); outline-offset: 1px; }
        input:focus { border-color: var(--signal); box-shadow: 0 0 0 2px var(--signal-soft); }
        button { height: 36px; border-radius: var(--r); border: 0; background: var(--signal); color: var(--on-signal); font: inherit; font-weight: 600; cursor: pointer; margin-top: 4px; transition: background .15s, transform .1s ease-out; }
        button:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
        button:active { transform: scale(.97); }
        button:disabled { opacity: .4; cursor: not-allowed; }
        .or { display: flex; align-items: center; gap: 10px; color: var(--muted); font-size: .75rem; margin-top: 6px; }
        .or::before, .or::after { content: ''; flex: 1; height: 1px; background: var(--border-2); }
        .sso { height: 36px; display: grid; place-items: center; border-radius: var(--r); border: 1px solid var(--border-2); color: var(--ink); font-weight: 600; text-decoration: none; transition: background .15s, transform .1s ease-out; }
        .sso:hover { background: var(--surface-2); }
        .sso:active { transform: scale(.97); }
        .sso:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
        .err { color: var(--red-t); font-size: 13px; background: var(--red-soft); padding: 8px 10px; border-radius: var(--r-sm); }
      `}</style>
    </div>
  );
}
