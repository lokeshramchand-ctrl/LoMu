'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useLibrary } from '@/player/library';
import { usePlayer } from '@/player/store';
import { HOME_SECTIONS, useSettings } from '@/player/settings';
import { PageHeader, Toggle } from '@/components/ui';
import { ThemeSelect } from '@/components/Nav';
import { Bento, Tile } from '@/components/Bento';
import { toast } from '@/lib/toast';
import { api, refreshSession } from '@/lib/http';
import { useAuth } from '@/player/auth';

export default function SettingsPage() {
  const dev = useSettings((s) => s.dev);
  const setDev = useSettings((s) => s.setDev);
  const autoplay = usePlayer((s) => s.autoplay);
  const { user, sync, lastSync, logout, local, admin } = useAuth();
  const [confirmClear, setConfirmClear] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const exportLibrary = () => {
    const { liked, history, playlists, albums, artists, savedPlaylists, recentSearches } = useLibrary.getState();
    const blob = new Blob([JSON.stringify({ app: 'lomu', exportedAt: new Date().toISOString(), liked, history, playlists, albums, artists, savedPlaylists, recentSearches }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `lomu-library-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Library exported');
  };

  return (
    <Bento className="fade-in stack">
      <PageHeader  title="Settings" />
        {local && <HubGroup />}
        {local && <UpdateGroup />}
        {!local && <Group span={7} title="Account">
          <Row
            label={user ? `Signed in as ${user}` : 'Not signed in'}
            hint={`Sync: ${sync === 'live' ? 'up to date' : sync}${lastSync ? ` · ${new Date(lastSync).toLocaleTimeString()}` : ''}`}
          >
            <button className="btn" disabled={signingOut} onClick={async () => { setSigningOut(true); await logout(); setSigningOut(false); }}>
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </Row>
          <PasswordRow />
        </Group>}

        <BlockedGroup />

        <Group span={5} title="Appearance">
          <Row label="Interface theme">
            <div style={{ width: 168 }}><ThemeSelect /></div>
          </Row>
        </Group>

        {!local && admin && <AccountsGroup />}

        <Group span={6} tall title="Today">
          {HOME_SECTIONS.map((s) => (
            <HomeToggle key={s.id} id={s.id} label={s.label} />
          ))}
        </Group>

        <Group span={6} title="Playback">
          <Row label="Autoplay">
            <Switch on={autoplay} label="Autoplay" onChange={(v) => usePlayer.setState({ autoplay: v })} />
          </Row>
        </Group>

        <Group span={6} title="Library">
          <Row label="Export library">
            <button className="btn" onClick={exportLibrary}>
              Export
            </button>
          </Row>
          <Row label="Import from Google Takeout">
            <Link href="/import" className="btn">Import</Link>
          </Row>
          <Row label="Clear listening history">
            {confirmClear ? (
              <span className="row" style={{ gap: 8 }}>
                <button className="btn sm" onClick={() => setConfirmClear(false)}>
                  Cancel
                </button>
                <button
                  className="btn sm primary"
                  onClick={() => {
                    useLibrary.setState({ history: [] });
                    setConfirmClear(false);
                    toast('History cleared');
                  }}
                >
                  Yes, clear it
                </button>
              </span>
            ) : (
              <button className="btn" onClick={() => setConfirmClear(true)}>
                Clear
              </button>
            )}
          </Row>
        </Group>


        <Group span={6} title="About">
          <Row label="Terms of use" hint="The rules for using this server.">
            <Link href="/terms" className="btn">Read</Link>
          </Row>
          <Row label="Privacy" hint="What is stored, logged and shared.">
            <Link href="/privacy" className="btn">Read</Link>
          </Row>
        </Group>

        <Group span={6} title="Developer">
          <Row label="Explore">
            <Switch on={dev.explore} label="Explore" onChange={(v) => setDev('explore', v)} />
          </Row>
          <Row label="Artist enrichment">
            <Switch on={dev.artistEnrichment} label="Artist enrichment" onChange={(v) => setDev('artistEnrichment', v)} />
          </Row>
          <Row label="Stream info">
            <Switch on={dev.streamInfo} label="Stream info" onChange={(v) => setDev('streamInfo', v)} />
          </Row>
        </Group>
    </Bento>
  );
}

type UpdateStatus = { current: string; packaged: boolean; state: 'idle' | 'checking' | 'downloading' | 'latest' | 'ready' | 'error'; version: string | null; percent: number; error: string | null };
type DesktopBridge = { updateStatus: () => Promise<UpdateStatus | null>; checkUpdate: () => Promise<UpdateStatus | null>; installUpdate: () => Promise<boolean> };

function UpdateGroup() {
  const [bridge] = useState(() => (typeof window === 'undefined' ? undefined : (window as unknown as { lomuDesktop?: DesktopBridge }).lomuDesktop));
  const [st, setSt] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const load = () => bridge.updateStatus().then((s) => live && setSt(s)).catch(() => {});
    load();
    const t = setInterval(load, 2000);
    return () => { live = false; clearInterval(t); };
  }, [bridge]);

  if (!bridge || !st) return null;
  const check = async () => {
    setBusy(true);
    try { setSt(await bridge.checkUpdate()); } finally { setBusy(false); }
  };
  const label = st.state === 'ready' ? `Version ${st.version} is ready` : st.state === 'downloading' ? `Downloading ${st.version ?? 'update'}… ${st.percent}%` : st.state === 'checking' || busy ? 'Checking for updates…' : st.state === 'latest' ? 'You have the latest version' : st.state === 'error' ? 'Could not check for updates' : 'Updates';
  const hint = !st.packaged ? 'Updates work only in the installed app.' : st.state === 'ready' ? 'LoMu closes and reopens on the new version.' : st.state === 'error' ? st.error ?? '' : `This PC has LoMu ${st.current}.`;

  return (
    <Group span={5} title="LoMu app">
      <Row label={label} hint={hint}>
        {st.state === 'ready' ? (
          <button className="btn primary sm" onClick={() => bridge.installUpdate()}>Update now</button>
        ) : (
          <button className="btn sm" disabled={busy || !st.packaged || st.state === 'checking' || st.state === 'downloading'} onClick={check}>{busy || st.state === 'checking' ? 'Checking…' : 'Check for updates'}</button>
        )}
      </Row>
    </Group>
  );
}

type Hub = { local: boolean; url: string | null; user: string | null; state: 'off' | 'syncing' | 'online' | 'offline' | 'error'; lastSync: number | null; pending: number; error: string | null; lan: string | null; route: 'direct' | 'lan' | null };

function HubGroup() {
  const [hub, setHub] = useState<Hub | null>(null);
  const [url, setUrl] = useState('');
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [lan, setLan] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const load = () => api('/api/hub', { cache: 'no-store' }).then((r) => r.json()).then((h) => live && setHub(h)).catch(() => {});
    load();
    const t = setInterval(load, 4000);
    return () => { live = false; clearInterval(t); };
  }, []);

  const call = async (method: string, body?: unknown, done?: string) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api('/api/hub', { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json();
      if (!r.ok) setErr(j.error ?? 'Something went wrong. Please try again.');
      else { setHub(j); setP(''); if (done) toast(done); }
    } catch { setErr('Could not reach the LoMu server. Check your connection.'); } finally { setBusy(false); }
  };

    if (!hub) return <Group span={7} title="Home server"><div className="skeleton" role="status" aria-label="Loading home server" style={{ height: 56, margin: 16, borderRadius: 6 }} /></Group>;
  const connected = !!hub?.url;
  const label = !connected ? 'Not connected' : hub!.state === 'online' ? 'Up to date' : hub!.state === 'syncing' ? 'Syncing…' : hub!.state === 'offline' ? 'Home server unreachable' : 'Problem';
  const hint = !connected
    ? ''
    : hub!.state === 'offline'
      ? `Everything is saved on this PC and will sync when ${new URL(hub!.url!).host} is back${hub!.pending ? ` (${hub!.pending} ${hub!.pending === 1 ? 'change' : 'changes'} waiting)` : ''}.`
      : hub!.state === 'error'
        ? hub!.error ?? 'Sync failed.'
        : `${hub!.user} on ${new URL(hub!.url!).host}${hub!.lastSync ? ` · last sync ${new Date(hub!.lastSync).toLocaleTimeString()}` : ''}${hub!.pending ? ` · ${hub!.pending} waiting` : ''}${hub!.route === 'lan' ? ' · via home network' : ''}`;

  return (
    <Group span={7} title="Home server">
      <Row label={label} hint={hint}>
        {connected && (
          <span className="row" style={{ gap: 8 }}>
            <button className="btn sm" disabled={busy} onClick={() => call('POST', { action: 'sync' }, 'Synced with your home server')}>{busy ? 'Working…' : 'Sync now'}</button>
            <button className="btn sm" disabled={busy} onClick={() => call('DELETE', undefined, 'Disconnected from your home server')}>Disconnect</button>
          </span>
        )}
      </Row>
      {(!connected || hub?.state === 'error') && (
        <form
          className="hubform"
          onSubmit={(e) => { e.preventDefault(); call('POST', { url, username: u, password: p, lan }, 'Connected to your home server'); }}
        >
          <label><span>Server address</span><input type="url" maxLength={300} name="server" spellCheck={false} autoComplete="url" placeholder="https://music.yourdomain.com" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
          <label><span>Username</span><input name="username" maxLength={64} spellCheck={false} autoComplete="username" value={u} onChange={(e) => setU(e.target.value)} /></label>
          <label><span>Password</span><input type="password" maxLength={1000} name="password" autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} /></label>
          <label><span>Home network address (optional)</span><input name="lan" maxLength={300} spellCheck={false} autoComplete="off" placeholder="192.168.1.10" inputMode="decimal" value={lan} onChange={(e) => setLan(e.target.value)} style={{ flexBasis: '100%' }} /></label>
          <button className="btn primary" disabled={busy || !u || !p || !url}>{busy ? 'Connecting…' : 'Connect'}</button>
          {err && <div className="err">{err}</div>}
        </form>
      )}
      {connected && (
        <form className="hubform" onSubmit={(e) => { e.preventDefault(); call('POST', { action: 'lan', lan }, lan.trim() ? 'Home network address saved' : 'Home network address cleared'); }}>
          <label><span>Home network address</span><input name="lan" maxLength={300} spellCheck={false} autoComplete="off" placeholder={hub?.lan ? `Home network address: ${hub.lan}` : 'Home network address, like 192.168.1.10…'} inputMode="decimal" value={lan} onChange={(e) => setLan(e.target.value)} /></label>
          <button className="btn sm" disabled={busy}>{lan.trim() ? 'Save' : hub?.lan ? 'Clear' : 'Save'}</button>
          {err && <div className="err">{err}</div>}
        </form>
      )}
      <style jsx>{`
        .hubform { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; padding: var(--sp-3) var(--sp-4); border-top: 1px solid var(--border); }
        .hubform input { width: 100%; height: 40px; padding: 0 12px; border-radius: var(--r-sm); border: 0; background: var(--surface-2); color: var(--ink); font: inherit; font-size: 14px; }
        .hubform label, .pwform label, .acform label { display: flex; flex-direction: column; gap: 4px; flex: 1 1 160px; min-width: 0; font-size: .8125rem; color: var(--muted); }
        .hubform input:focus-visible, .pwform input:focus-visible, .acform input:focus-visible { outline: 2px solid var(--ink); outline-offset: 1px; }
        .hubform input:focus { box-shadow: 0 0 0 2px var(--ink); }
        .err { flex-basis: 100%; color: var(--red-t); font-size: 13px; background: var(--red-soft); padding: 8px 10px; border-radius: var(--r-sm); }
      `}</style>
    </Group>
  );
}

function HomeToggle({ id, label }: { id: (typeof HOME_SECTIONS)[number]['id']; label: string }) {
  const on = useSettings((s) => s.home[id]);
  return (
    <div className="hp">
      <Toggle on={on} label={label} onChange={(v) => useSettings.getState().setHome(id, v)} />
      <style jsx>{`
        .hp { padding: 0 var(--sp-4); }
        .hp + .hp { border-top: 1px solid var(--border); }
        .hp :global(.tg) { border-bottom: 0; }
      `}</style>
    </div>
  );
}

function BlockedGroup() {
  const blocked = useLibrary((s) => s.blocked);
  const unblock = useLibrary((s) => s.unblockArtist);
  const list = Object.entries(blocked).sort((a, b) => b[1].at - a[1].at);
  return (
    <Group span={6} title="Never recommend" sub="Artists you blocked from a song's menu. They are dropped from every mix.">
      {!list.length && <Row label="Nothing blocked" hint="Open a song's menu and choose Never recommend." />}
      {list.map(([key, v]) => (
        <Row key={key} label={v.name}>
          <button className="btn" onClick={() => unblock(key)}>Allow again</button>
        </Row>
      ))}
    </Group>
  );
}

function Group({ title, sub, span = 6, tall, children }: { title: string; sub?: string; span?: number; tall?: boolean; children: React.ReactNode }) {
  return (
    <Tile span={span} md={12} flush tone="card" className={tall ? 'rs2' : undefined} title={title} sub={sub} label={title}>
      <div className="grp">{children}</div>
      <style jsx>{`
        .grp { border-top: 1px solid var(--border); }
      `}</style>
    </Tile>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="r">
      <div className="grow">
        <div className="l">{label}</div>
        {hint && <div className="h">{hint}</div>}
      </div>
      {children}
      <style jsx>{`
        .r { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-3) var(--sp-4); }
        .r + .r { border-top: 1px solid var(--border); }
        .l { font-weight: 500; font-size: 15px; color: var(--ink); }
        .h { color: var(--muted); font-size: 13px; margin-top: 2px; line-height: 1.4; }
        @media (max-width: 600px) { .r { flex-wrap: wrap; } }
      `}</style>
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} className={`sw${on ? ' on' : ''}`} onClick={() => onChange(!on)}>
      <i />
      <style jsx>{`
                .sw { width: 40px; height: 24px; border-radius: 999px; background: var(--border-2); position: relative; flex: none; transition: background .2s var(--ease); }
                @media (pointer: coarse) { .sw::after { content: ''; position: absolute; inset: -10px -4px; } }
                .sw i { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: var(--ink); transition: transform .2s var(--ease); }
                .sw.on { background: var(--signal); }
                .sw.on i { transform: translateX(16px); background: var(--on-signal); }
      `}</style>
    </button>
  );
}

function PasswordRow() {
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await refreshSession();
      const r = await fetch('/api/auth/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ current: cur, next }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return setErr(j.error ?? 'Could not change the password');
      setOpen(false);
      setCur('');
      setNext('');
      toast('Password changed. LoMu signed out your other devices.');
    } catch { setErr('Could not reach the LoMu server. Check your connection.'); } finally { setBusy(false); }
  };
  return (
    <>
      <Row label="Password">
        <button className="btn" onClick={() => setOpen((o) => !o)}>{open ? 'Cancel' : 'Change'}</button>
      </Row>
      {open && (
        <form className="pwform" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <label><span>Current password</span><input type="password" maxLength={1000} name="current-password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></label>
          <label><span>New password, at least 8 characters</span><input type="password" maxLength={200} name="new-password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
          <button className="btn primary" disabled={busy || !cur || next.length < 8}>{busy ? 'Saving…' : 'Save'}</button>
          {err && <div className="err">{err}</div>}
        </form>
      )}
      <style jsx>{`
        .pwform { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; padding: var(--sp-3) var(--sp-4); border-top: 1px solid var(--border); }
        .pwform input { width: 100%; height: 40px; padding: 0 12px; border-radius: var(--r-sm); border: 0; background: var(--surface-2); color: var(--ink); font: inherit; font-size: 14px; }
        .hubform input:focus-visible, .pwform input:focus-visible, .acform input:focus-visible { outline: 2px solid var(--ink); outline-offset: 1px; }
        .pwform input:focus { box-shadow: 0 0 0 2px var(--ink); }
        .err { flex-basis: 100%; color: var(--red-t); font-size: 13px; background: var(--red-soft); padding: 8px 10px; border-radius: var(--r-sm); }
      `}</style>
    </>
  );
}

type Acct = { id: number; username: string; role: 'admin' | 'user'; disabled: boolean; created: number; devices: number };

function AccountsGroup() {
  const me = useAuth((s) => s.user);
  const [users, setUsers] = useState<Acct[] | null>(null);
  const [max, setMax] = useState(4);
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<number | null>(null);

  const load = () => api('/api/users', { cache: 'no-store' }).then((r) => r.json()).then((j) => { if (j.users) { setUsers(j.users); setMax(j.max); } }).catch(() => {});
  useEffect(() => { load(); }, []);

  const call = async (method: string, body?: unknown, query = '', done?: string) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api('/api/users' + query, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return setErr(j.error ?? 'Something went wrong. Please try again.');
      await load();
      if (done) toast(done);
      return true;
    } catch { setErr('Could not reach the LoMu server. Check your connection.'); } finally { setBusy(false); }
  };

  const full = (users?.length ?? 0) >= max;
  return (
    <Group span={12} title="Accounts">
      {!users && <div className="skeleton" role="status" aria-label="Loading accounts" style={{ height: 56, margin: 16, borderRadius: 6 }} />}
      {users?.map((a) => (
        <Row key={a.id} label={`${a.username}${a.username === me ? ' (you)' : ''}${a.role === 'admin' ? ' · admin' : ''}${a.disabled ? ' · paused' : ''}`} hint={`${a.devices} signed-in ${a.devices === 1 ? 'device' : 'devices'} · since ${new Date(a.created).toLocaleDateString()}`}>
          {a.username !== me && (
            <span className="row" style={{ gap: 8 }}>
              <button className="btn sm" disabled={busy} onClick={() => call('PATCH', { id: a.id, disabled: !a.disabled }, '', a.disabled ? 'Account resumed' : 'Account paused')}>{a.disabled ? 'Resume' : 'Pause'}</button>
              {confirm === a.id ? (
                <button className="btn sm primary" disabled={busy} onClick={async () => { if (await call('DELETE', undefined, `?id=${a.id}`, 'Account removed')) setConfirm(null); }}>Delete everything</button>
              ) : (
                <button className="btn sm" disabled={busy} onClick={() => setConfirm(a.id)}>Remove</button>
              )}
            </span>
          )}
        </Row>
      ))}
      <form className="acform" onSubmit={async (e) => { e.preventDefault(); if (await call('POST', { username: name, password: pw })) { setName(''); setPw(''); toast('Account added'); } }}>
        <label><span>Username</span><input name="new-username" placeholder="Letters and digits" maxLength={32} pattern="[A-Za-z0-9._-]{2,32}" title="2 to 32 letters, digits, dot, dash or underscore" spellCheck={false} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} disabled={full} /></label>
        <label><span>Password, at least 8 characters</span><input type="password" maxLength={200} name="new-account-password" placeholder="At least 8 characters" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} disabled={full} /></label>
        <button className="btn primary" disabled={busy || full || name.trim().length < 2 || pw.length < 8}>{full ? 'Full' : 'Add account'}</button>
        {err && <div className="err">{err}</div>}
      </form>
      <style jsx>{`
        .acform { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; padding: var(--sp-3) var(--sp-4); border-top: 1px solid var(--border); }
        .acform input { width: 100%; height: 40px; padding: 0 12px; border-radius: var(--r-sm); border: 0; background: var(--surface-2); color: var(--ink); font: inherit; font-size: 14px; }
        .hubform input:focus-visible, .pwform input:focus-visible, .acform input:focus-visible { outline: 2px solid var(--ink); outline-offset: 1px; }
        .acform input:focus { box-shadow: 0 0 0 2px var(--ink); }
        .err { flex-basis: 100%; color: var(--red-t); font-size: 13px; background: var(--red-soft); padding: 8px 10px; border-radius: var(--r-sm); }
      `}</style>
    </Group>
  );
}
