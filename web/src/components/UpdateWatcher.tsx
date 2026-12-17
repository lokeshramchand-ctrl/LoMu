'use client';
import { useEffect, useState } from 'react';
import { usePlayer } from '@/player/store';

type Bridge = { platform?: string; updateStatus: () => Promise<{ state: string } | null>; installUpdate: () => Promise<boolean> };
const bridge = () => (typeof window === 'undefined' ? undefined : (window as unknown as { lomuDesktop?: Bridge }).lomuDesktop);

const POLL_MS = 5 * 60_000;
const IDLE_MS = 2 * 60_000;

export function UpdateWatcher() {
  useEffect(() => {
    if (bridge()) return;
    let base: string | null = null;
    let stale = false;
    let last = Date.now();
    const touch = () => (last = Date.now());
    const apply = () => {
      if (!stale || usePlayer.getState().playing) return;
      if (document.visibilityState === 'hidden' || Date.now() - last > IDLE_MS) location.reload();
    };
    const check = async () => {
      try {
        const r = await fetch('/api/health', { cache: 'no-store' });
        const { version } = (await r.json()) as { version?: string };
        if (!version || version === 'dev') return;
        if (base === null) base = version;
        else if (version !== base) stale = true;
        apply();
      } catch {
      }
    };
    const events = ['pointerdown', 'keydown', 'scroll'] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    document.addEventListener('visibilitychange', apply);
    const unsub = usePlayer.subscribe((s, p) => s.playing !== p.playing && apply());
    const poll = setInterval(check, POLL_MS);
    const idle = setInterval(apply, 30_000);
    check();
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch));
      document.removeEventListener('visibilitychange', apply);
      unsub();
      clearInterval(poll);
      clearInterval(idle);
    };
  }, []);
  return null;
}

export function UpdatePill() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const b = bridge();
    if (!b) return;
    let live = true;
    const load = () => b.updateStatus().then((s) => live && setReady(s?.state === 'ready')).catch(() => {});
    load();
    const t = setInterval(load, 20_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  if (!ready) return null;
  const mac = bridge()?.platform === 'darwin';
  return (
    <button className="upd-pill" onClick={() => bridge()?.installUpdate()}>
      {mac ? 'Update available' : 'Restart to update'}
      <style jsx>{`
        .upd-pill { height: 34px; padding: 0 14px; border-radius: 999px; background: var(--ink); color: var(--on-ink); font-size: 13px; font-weight: 500; white-space: nowrap; transition: transform .1s ease-out; }
        .upd-pill:active { transform: scale(.96); }
      `}</style>
    </button>
  );
}
