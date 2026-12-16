import 'server-only';
import { isLanHost } from '@/lib/lan';
import { audit } from './audit';

type Entry = { n: number; until: number; logged?: boolean };

export function limiter(max: number, windowMs: number, cap = 5000) {
  const m = new Map<string, Entry>();
  const live = (k: string): Entry | undefined => {
    const e = m.get(k);
    if (e && e.until <= Date.now()) {
      m.delete(k);
      return undefined;
    }
    return e;
  };
  const makeRoom = () => {
    const now = Date.now();
    let weakest: string | undefined;
    let least = Infinity;
    for (const [k, e] of m) {
      if (e.until <= now) m.delete(k);
      else if (e.n < least) {
        least = e.n;
        weakest = k;
      }
    }
    if (m.size >= cap && weakest !== undefined) m.delete(weakest);
  };
  return {
    blocked(k: string): number {
      const e = live(k);
      return e && e.n >= max ? Math.ceil((e.until - Date.now()) / 1000) : 0;
    },
    fail(k: string) {
      const e = live(k);
      if (e) e.n++;
      else {
        if (m.size >= cap) makeRoom();
        m.set(k, { n: 1, until: Date.now() + windowMs });
      }
    },
    // Counts one request; returns seconds to wait once max requests have been used in the window, else 0.
    take(k: string): number {
      const w = this.blocked(k);
      if (!w) this.fail(k);
      return w;
    },
    entry: live,
    clear(k: string) {
      m.delete(k);
    },
    size: () => m.size,
  };
}

export function guard(l: ReturnType<typeof limiter>, key: string, scope: string): Response | null {
  const wait = l.take(key);
  if (!wait) return null;
  const e = l.entry(key);
  if (e && !e.logged) {
    e.logged = true;
    audit('rate_limited', { scope, key });
  }
  return Response.json({ error: 'too many requests, slow down' }, { status: 429, headers: { 'retry-after': String(wait) } });
}

// LOMU_RATE_SCALE=2 doubles the general API budgets (not the login ones) if normal use ever hits 429.
export const scaled = (max: number) => Math.round(max * (Number(process.env.LOMU_RATE_SCALE) > 0 ? Number(process.env.LOMU_RATE_SCALE) : 1));

let warned = false;
export function clientIp(req: Request): string {
  if (process.env.LOMU_REQUIRE_HTTPS === '1' && isLanHost(req.headers.get('host'))) return 'lan';
  const hops = Math.max(1, Number(process.env.LOMU_PROXY_HOPS) || 1);
  const parts = (req.headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  // Behind a real proxy a short or missing chain means LOMU_PROXY_HOPS is wrong and every client would share one rate-limit bucket.
  if (!warned && process.env.LOMU_REQUIRE_HTTPS === '1' && parts.length < hops && req.headers.get('x-forwarded-proto') === 'https') {
    warned = true;
    audit('proxy_hops_mismatch', { hops, forwardedFor: parts.length });
  }
  return parts.length ? parts[Math.max(0, parts.length - hops)] : 'local';
}
