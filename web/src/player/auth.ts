'use client';
import { create } from 'zustand';
import { onSignedOut } from '@/lib/http';

type AuthState = {
  status: 'loading' | 'setup' | 'login' | 'ready';
  user: string | null;
  needsCode: boolean;
  admin: boolean;
  local: boolean;
  keycloak: string | null;
  error: string | null;
  sync: 'off' | 'syncing' | 'live' | 'error';
  lastSync: number | null;
  refresh: () => Promise<void>;
  submit: (mode: 'setup' | 'login', username: string, password: string, code?: string) => Promise<void>;
  logout: () => Promise<void>;
};

const ACCOUNT_KEY = 'lomu-account';
const PER_ACCOUNT_KEYS = ['lomu-library', 'lomu-sync-seq', 'lomu-sleep', 'lomu-player', 'lomu-queue-at', 'lomu-queue-seen'];

export function adoptAccount(user: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  const owner = localStorage.getItem(ACCOUNT_KEY);
  if (owner === user.toLowerCase()) return false;
  const reset = owner !== null;
  if (reset) for (const k of PER_ACCOUNT_KEYS) localStorage.removeItem(k);
  localStorage.setItem(ACCOUNT_KEY, user.toLowerCase());
  return reset;
}

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  user: null,
  needsCode: false,
  admin: false,
  local: false,
  keycloak: null,
  error: null,
  sync: 'off',
  lastSync: null,
  async refresh() {
    try {
      const r = await fetch('/api/auth/status', { cache: 'no-store' });
      const s = (await r.json()) as { setup: boolean; user: string | null; role?: 'admin' | 'user' | null; needsCode?: boolean; local?: boolean; keycloak?: string | null };
      set({ local: !!s.local, keycloak: s.keycloak ?? null, admin: s.role === 'admin' });
      if (!s.setup) return set({ status: 'setup', user: null, needsCode: !!s.needsCode });
      if (s.user) {
        if (!s.local && adoptAccount(s.user)) return location.reload();
        set({ status: 'ready', user: s.user });
        return;
      }
      const rr = await fetch('/api/auth/refresh', { method: 'POST' });
      if (rr.ok) return get().refresh();
      set({ status: 'login', user: null });
    } catch {
      set({ status: 'ready', user: get().user });
    }
  },
  async submit(mode, username, password, code) {
    set({ error: null });
    let r: Response;
    try {
      r = await fetch(`/api/auth/${mode}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password, code }) });
    } catch {
      return set({ error: 'Could not reach the LoMu server. Check your connection and try again.' });
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return set({ error: j.error ?? 'Something went wrong' });
    if (!get().local && adoptAccount(j.user ?? username)) return location.reload();
    set({ status: 'ready', user: j.user ?? username, admin: j.role === 'admin' });
  },
  async logout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    set({ status: 'login', user: null, admin: false, sync: 'off' });
  },
}));

onSignedOut(() => useAuth.setState({ status: 'login' }));
