import 'server-only';
import { getSetting, setSetting } from './db';
import { checkAddresses, isNetworkError, parseAddresses, reach } from './lanfetch';
import { applyRemote, currentSeq, onChange, pull, type Row } from './sync';
import { readStale, writeStale } from './yt';
import { dayKey } from './recs-core';
import type { Shelf } from '@/lib/types';
import type { RecsProfile } from './recs-profile';

const LOCAL = 1;

export type HubStatus = {
  local: boolean;
  url: string | null;
  user: string | null;
  state: 'off' | 'syncing' | 'online' | 'offline' | 'error';
  lastSync: number | null;
  pending: number;
  error: string | null;
  lan: string | null;
  route: 'direct' | 'lan' | null;
};

type Runtime = {
  state: HubStatus['state'];
  lastSync: number | null;
  error: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
  failures: number;
  started: boolean;
  refreshing: Promise<boolean> | null;
  route: 'direct' | 'lan' | null;
  address: string | null;
  gen: number;
};
type G = typeof globalThis & { __lomuHub?: Runtime };
const rt: Runtime = ((globalThis as G).__lomuHub ??= {
  state: 'off', lastSync: null, error: null, timer: null, running: false, failures: 0, started: false, refreshing: null, route: null, address: null, gen: 0,
});
rt.gen ??= 0;

const num = (k: string) => Number(getSetting(k) ?? 0) || 0;
const POLL = 20_000;
const MAX_BACKOFF = 5 * 60_000;

export function hubStatus(): HubStatus {
  const url = getSetting('hub_url') || null;
  return {
    local: !!process.env.LOMU_LOCAL_TOKEN,
    url,
    user: getSetting('hub_user') || null,
    state: url ? rt.state : 'off',
    lastSync: rt.lastSync,
    pending: url ? Math.max(0, currentSeq(LOCAL) - num('hub_pushed')) : 0,
    error: rt.error,
    lan: getSetting('hub_lan') || null,
    route: rt.route,
  };
}

const base = () => (getSetting('hub_url') ?? '').replace(/\/+$/, '');

async function transport(url: string, init: RequestInit, timeoutMs: number | null): Promise<Response> {
  const lan = getSetting('hub_lan') || null;
  const { res, route, address } = await reach(
    url,
    // The hub refuses requests with no User-Agent (the home-network path sends none), so identify as the desktop app.
    { ...init, headers: { 'user-agent': 'LoMu-Desktop', ...(init.headers as Record<string, string> | undefined) }, signal: init.signal ?? (timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined) },
    { lan, preferLan: rt.route === 'lan', attemptMs: 7000, lastGood: rt.address },
  );
  rt.route = lan ? route : 'direct';
  rt.address = route === 'lan' ? address : rt.address;
  return res;
}

async function hubFetch(path: string, init: RequestInit = {}, auth = true, timeoutMs: number | null = 25_000): Promise<Response> {
  const go = () =>
    transport(
      base() + path,
      {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          'x-lomu-device': 'desktop',
          ...(auth && getSetting('hub_access') ? { authorization: `Bearer ${getSetting('hub_access')}` } : {}),
        },
      },
      timeoutMs,
    );
  let r = await go();
  if (r.status === 401 && auth && (await refreshTokens())) r = await go();
  return r;
}

async function learnLan() {
  try {
    if (getSetting('hub_lan')) return;
    const r = await hubFetch('/api/auth/status', {}, true, 10_000);
    const j = (await r.json()) as { lan?: string | null };
    const found = parseAddresses(j.lan);
    if (found.length) setSetting('hub_lan', found.join(','));
  } catch {
  }
}

export function setHubLan(address: string) {
  const { ok, bad } = checkAddresses(address);
  if (bad.length) throw new Error(`Not a home network address: ${bad.join(', ')}. Use addresses like 192.168.1.10 or 192.168.1.20, separated by commas.`);
  setSetting('hub_lan', ok.join(','));
  rt.route = null;
  rt.address = null;
  if (getSetting('hub_url') && !rt.running) kick(0);
}

export const hubConfigured = () => !!process.env.LOMU_LOCAL_TOKEN && !!getSetting('hub_url');

export async function hubConnect(path: string, init: RequestInit = {}, stream = false): Promise<Response | null> {
  if (!process.env.LOMU_LOCAL_TOKEN || !getSetting('hub_url') || rt.state === 'error') return null;
  try {
    const r = await hubFetch('/api/connect/' + path, init, true, stream ? null : 10_000);
    return r.ok || r.status === 404 || r.status === 409 || r.status === 400 ? r : null;
  } catch {
    return null;
  }
}

const recsKey = (tz?: number) => `hub:recs:${tz ?? 'srv'}`;

export async function hubRecs(tz?: number): Promise<Shelf[] | null> {
  if (!hubConfigured() || rt.state === 'error' || rt.state === 'offline') return null;
  try {
    const r = await hubFetch(`/api/recs${tz === undefined ? '' : `?tz=${tz}`}`, {}, true, 30_000);
    if (!r.ok) return null;
    const shelves = (await r.json()) as Shelf[];
    if (!Array.isArray(shelves) || !shelves.length) return null;
    writeStale(recsKey(tz), { day: dayKey(Date.now(), tz), shelves });
    return shelves;
  } catch {
    return null;
  }
}

export function lastHubRecs(tz?: number, now = Date.now()): Shelf[] | null {
  if (!hubConfigured()) return null;
  const kept = readStale<{ day: string; shelves: Shelf[] }>(recsKey(tz));
  return kept?.day === dayKey(now, tz) && Array.isArray(kept.shelves) && kept.shelves.length ? kept.shelves : null;
}

const POOL_EVERY = 6 * 3600_000;

let stocking = false;

async function stockOffline() {
  if (stocking) return;
  stocking = true;
  try {
    const tz = new Date().getTimezoneOffset();
    if (!lastHubRecs(tz)) await hubRecs(tz);
    if (Date.now() - num('hub_pool_at') < POOL_EVERY) return;
    setSetting('hub_pool_at', String(Date.now()));
    const n = await (await import('./recs')).warmRadioPool(LOCAL);
    if (n) console.log(`[hub] offline radio pool holds ${n} tracks`);
  } catch (e) {
    console.error('[hub] could not stock mixes for offline use', e instanceof Error ? e.message : e);
  } finally {
    stocking = false;
  }
}

// How the home server models this account. It builds the account's mixes and remembers what it was shown, so its
// view is the one that matches the mixes; the local copy answers only when it cannot be reached.
export async function hubProfile(): Promise<RecsProfile | null> {
  if (!hubConfigured() || rt.state === 'error' || rt.state === 'offline') return null;
  try {
    const r = await hubFetch('/api/recs/profile', {}, true, 30_000);
    if (!r.ok) return null;
    const profile = (await r.json()) as RecsProfile;
    return profile && typeof profile === 'object' && !Array.isArray(profile) ? profile : null;
  } catch {
    return null;
  }
}

function refreshTokens(): Promise<boolean> {
  rt.refreshing ??= (async () => {
    try {
      const refresh = getSetting('hub_refresh');
      if (!refresh) return false;
      const r = await transport(
        base() + '/api/auth/refresh',
        { method: 'POST', headers: { 'content-type': 'application/json', 'x-lomu-device': 'desktop' }, body: JSON.stringify({ refresh }) },
        20_000,
      );
      if (!r.ok) return false;
      const t = (await r.json()) as { access: string; refresh: string };
      setSetting('hub_access', t.access);
      setSetting('hub_refresh', t.refresh);
      return true;
    } catch {
      return false;
    } finally {
      rt.refreshing = null;
    }
  })();
  return rt.refreshing;
}

export async function connectHub(url: string, username: string, password: string, lan = ''): Promise<void> {
  const u = url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(u)) throw new Error('Start the address with https://');
  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    throw new Error('That is not a valid address');
  }
  if (parsed.username || parsed.password || !parsed.hostname || parsed.search || parsed.hash) throw new Error('Use just the server address, like https://lomu.example.com');
  const lanCheck = checkAddresses(lan);
  if (lanCheck.bad.length) throw new Error(`Not a home network address: ${lanCheck.bad.join(', ')}. Use addresses like 192.168.1.10 or 192.168.1.20, separated by commas.`);
  if (lanCheck.ok.length) setSetting('hub_lan', lanCheck.ok.join(','));
  rt.route = null;
  let r: Response;
  try {
    r = await transport(
      u + '/api/auth/login',
      { method: 'POST', headers: { 'content-type': 'application/json', 'x-lomu-device': 'desktop' }, body: JSON.stringify({ username, password }) },
      20_000,
    );
  } catch (e) {
    console.error('[hub] could not reach', u, (e as { cause?: unknown }).cause ?? e);
    throw new Error(
      getSetting('hub_lan')
        ? "Can't reach that server, either by its name or at its home network address."
        : "Can't reach that server. Check the address and your internet connection. If you are on the same network as the server, add its home network address (like 192.168.1.10).",
    );
  }
  const j = (await r.json().catch(() => ({}))) as { access?: string; refresh?: string; error?: string };
  if (!r.ok || !j.access || !j.refresh) throw new Error(j.error ?? `The server answered ${r.status}. Is this the LoMu address?`);
  rt.gen++;
  setSetting('hub_url', u);
  setSetting('hub_user', username.trim());
  setSetting('hub_access', j.access);
  setSetting('hub_refresh', j.refresh);
  setSetting('hub_seq', '0');
  setSetting('hub_pushed', '0');
  void learnLan();
  rt.error = null;
  rt.failures = 0;
  rt.state = 'syncing';
  kick(0);
}

export function syncNow() {
  if (getSetting('hub_url') && !rt.running) kick(0);
}

export function disconnectHub() {
  rt.gen++;
  for (const k of ['hub_url', 'hub_user', 'hub_access', 'hub_refresh', 'hub_seq', 'hub_pushed', 'hub_lan']) setSetting(k, '');
  if (rt.timer) clearTimeout(rt.timer);
  rt.timer = null;
  rt.state = 'off';
  rt.error = null;
}

export async function syncHub(): Promise<void> {
  if (rt.running || !getSetting('hub_url')) return;
  rt.running = true;
  rt.state = 'syncing';
  const gen = rt.gen;
  const stale = () => rt.gen !== gen;
  try {
    for (;;) {
      const since = num('hub_seq');
      const r = await hubFetch(`/api/sync?since=${since}`);
      if (stale()) return;
      if (r.status === 401) throw new HubAuthError();
      if (!r.ok) throw new Error(`hub answered ${r.status}`);
      const { seq, docs } = (await r.json()) as { seq: number; docs: Row[] };
      if (stale()) return;
      if (!docs.length) break;
      const { before, after } = applyRemote(LOCAL, docs);
      if (before === num('hub_pushed')) setSetting('hub_pushed', String(after));
      setSetting('hub_seq', String(seq));
      if (docs.length < 2000) break;
    }
    for (;;) {
      const from = num('hub_pushed');
      const { docs } = pull(LOCAL, from, 1000);
      if (!docs.length) break;
      const r = await hubFetch('/api/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ docs: docs.map((d) => ({ kind: d.kind, key: d.key, value: d.value, updated: d.updated, deleted: d.deleted })) }),
      });
      if (stale()) return;
      if (r.status === 401) throw new HubAuthError();
      if (!r.ok) throw new Error(`hub answered ${r.status}`);
      const res = (await r.json()) as { before?: number; seq: number; applied: number };
      if (stale()) return;
      setSetting('hub_pushed', String(docs[docs.length - 1].seq));
      if (res.before === num('hub_seq')) setSetting('hub_seq', String(res.seq));
      if (docs.length < 1000) break;
    }
    rt.state = 'online';
    rt.lastSync = Date.now();
    rt.error = null;
    rt.failures = 0;
    void stockOffline();
  } catch (e) {
    if (stale()) return;
    rt.failures++;
    if (e instanceof HubAuthError) {
      rt.state = 'error';
      rt.error = 'Signed out of the hub. Sign in again in Settings.';
    } else if (isNetworkError(e)) {
      rt.state = 'offline';
      rt.error = null;
    } else {
      rt.state = 'error';
      rt.error = e instanceof Error ? e.message : String(e);
    }
  } finally {
    rt.running = false;
    if (getSetting('hub_url')) kick(stale() ? 0 : rt.state === 'online' ? POLL : Math.min(MAX_BACKOFF, POLL * 2 ** Math.min(rt.failures, 5)));
  }
}

class HubAuthError extends Error {}

function kick(delay: number) {
  if (rt.timer) clearTimeout(rt.timer);
  rt.timer = setTimeout(() => {
    rt.timer = null;
    void syncHub();
  }, delay);
}

export function startHub() {
  if (rt.started) return;
  rt.started = true;
  onChange(LOCAL, () => {
    if (getSetting('hub_url') && !rt.running && rt.state !== 'offline') kick(1500);
  });
  if (getSetting('hub_url')) kick(2000);
}
