import 'server-only';
import crypto from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { db, getSetting, setSetting } from './db';
import { audit } from './audit';
import { clientIp, guard, limiter, scaled } from './ratelimit';
import { getUser, hasOwner, createOwner, toUser, type User, type UserRow } from './users';

export * from './users';

const ACCESS_TTL = 15 * 60;
const REFRESH_TTL = 60 * 24 * 3600;

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

let secretKey: Buffer | null = null;
function secret(): Buffer {
  if (secretKey) return secretKey;
  const fromEnv = process.env.LOMU_JWT_SECRET;
  if (fromEnv) {
    if (fromEnv.length < 32) throw new Error('LOMU_JWT_SECRET must be at least 32 characters');
    return (secretKey = crypto.createHash('sha256').update(fromEnv).digest());
  }
  let s = getSetting('jwt_secret');
  if (!s) {
    s = crypto.randomBytes(32).toString('hex');
    setSetting('jwt_secret', s);
  }
  return (secretKey = Buffer.from(s, 'hex'));
}

function sign(payload: Record<string, unknown>): string {
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret()).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

export function verify(token: string | undefined | null, allowExpired = false): { sub: string; uid?: number; iat: number } | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const expect = crypto.createHmac('sha256', secret()).update(`${parts[0]}.${parts[1]}`).digest();
  let got: Buffer;
  try {
    got = Buffer.from(parts[2], 'base64url');
  } catch {
    return null;
  }
  if (got.length !== expect.length || !crypto.timingSafeEqual(got, expect)) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (typeof p.exp !== 'number' || (!allowExpired && p.exp < Date.now() / 1000)) return null;
    return { sub: String(p.sub), uid: typeof p.uid === 'number' ? p.uid : undefined, iat: typeof p.iat === 'number' ? p.iat : 0 };
  } catch {
    return null;
  }
}

export type Tokens = { access: string; refresh: string; expiresIn: number };

// Browsers live on the httpOnly cookies and never need the tokens in a response body, so only native clients (Android, desktop hub) get them there.
export const bodyTokens = (req: Request, t: Tokens): Partial<Tokens> => (req.headers.get('x-lomu-device') ? t : {});

const MAX_SESSIONS = 25;
const REUSE_GRACE_MS = 10_000;

export function issueTokens(user: User, device = 'web'): Tokens {
  const now = Math.floor(Date.now() / 1000);
  const access = sign({ sub: user.username, uid: user.id, iat: now, exp: now + ACCESS_TTL });
  const refresh = crypto.randomBytes(32).toString('base64url');
  const d = db();
  d.prepare('DELETE FROM refresh WHERE expires < ?').run(Date.now());
  d.prepare('INSERT INTO refresh (hash, expires, device, uid) VALUES (?, ?, ?, ?)').run(sha(refresh), Date.now() + REFRESH_TTL * 1000, device.slice(0, 40), user.id);
  d.prepare('DELETE FROM refresh WHERE uid = ? AND hash NOT IN (SELECT hash FROM refresh WHERE uid = ? ORDER BY expires DESC LIMIT ?)').run(user.id, user.id, MAX_SESSIONS);
  return { access, refresh, expiresIn: ACCESS_TTL };
}

export function rotate(refresh: string, device = 'web'): (Tokens & { user: User }) | null {
  const d = db();
  const row = d.prepare('SELECT expires, uid, device FROM refresh WHERE hash = ?').get(sha(refresh)) as { expires: number; uid: number; device: string | null } | undefined;
  if (!row || row.expires < Date.now()) return null;
  if (row.expires <= Date.now() + REUSE_GRACE_MS && row.device !== device.slice(0, 40)) return null;
  d.prepare('UPDATE refresh SET expires = MIN(expires, ?) WHERE hash = ?').run(Date.now() + REUSE_GRACE_MS, sha(refresh));
  const user = getUser(row.uid);
  return user ? { ...issueTokens(user, device), user } : null;
}

export function endSession(refresh: string) {
  db().prepare('DELETE FROM refresh WHERE hash = ?').run(sha(refresh));
}

const COOKIE = { httpOnly: true, sameSite: 'lax' as const, path: '/' };

export async function setAuthCookies(t: Tokens) {
  const c = await cookies();
  const secure = process.env.LOMU_SECURE_COOKIES === '1' || (await headers()).get('x-forwarded-proto')?.split(',')[0].trim() === 'https';
  c.set('lomu_at', t.access, { ...COOKIE, secure, maxAge: ACCESS_TTL });
  c.set('lomu_rt', t.refresh, { ...COOKIE, secure, maxAge: REFRESH_TTL });
}

export async function clearAuthCookies() {
  const c = await cookies();
  c.delete('lomu_at');
  c.delete('lomu_rt');
}

// On globalThis because the startup hook and the route handlers are bundled separately and would each get their own copy.
type G = typeof globalThis & { __lomuSetupCode?: string };

// The code first-run setup needs. On a public deployment with none configured, make one and print it, so a fresh server can never be claimed by whoever finds it first.
export function setupCode(): string | null {
  if (process.env.LOMU_SETUP_CODE) return process.env.LOMU_SETUP_CODE;
  if (process.env.LOMU_REQUIRE_HTTPS !== '1' || hasOwner()) return null;
  const g = globalThis as G;
  if (!g.__lomuSetupCode) {
    g.__lomuSetupCode = crypto.randomBytes(9).toString('base64url');
    audit('setup_code_generated', { code: g.__lomuSetupCode, note: 'LOMU_SETUP_CODE is not set; use this code to create the first account' });
  }
  return g.__lomuSetupCode;
}

export const isLocalMode = () => !!process.env.LOMU_LOCAL_TOKEN;

async function localOwner(h: Headers): Promise<User | null> {
  const want = process.env.LOMU_LOCAL_TOKEN;
  const got = h.get('x-lomu-local');
  if (!want || !got) return null;
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  if (!hasOwner()) await createOwner('local', crypto.randomBytes(24).toString('hex')).catch(() => {});
  const r = db().prepare('SELECT id, username, role FROM users ORDER BY id LIMIT 1').get() as { id: number; username: string; role: string };
  return toUser(r);
}

export async function currentUser(): Promise<User | null> {
  const h = await headers();
  const local = await localOwner(h);
  if (local) return local;
  const bearer = h.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  const c = await cookies();
  const v = verify(bearer ?? c.get('lomu_at')?.value);
  if (!v) return null;
  const row = (
    v.uid !== undefined
      ? db().prepare('SELECT id, username, role, disabled, valid_from FROM users WHERE id = ? AND username = ?').get(v.uid, v.sub)
      : db().prepare('SELECT id, username, role, disabled, valid_from FROM users WHERE username = ?').get(v.sub)
  ) as UserRow | undefined;
  return row && !row.disabled && v.iat >= (row.valid_from ?? 0) ? toUser(row) : null;
}

const misses = limiter(120, 10 * 60_000);
const alerted = limiter(1, 10 * 60_000);
const perUser = limiter(scaled(1500), 60_000);

export async function requireUser(): Promise<User | Response> {
  const u = await currentUser();
  if (u) return guard(perUser, String(u.id), 'api') ?? u;
  const at = (await cookies()).get('lomu_at')?.value;
  if (at && verify(at, true) && !verify(at)) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const ip = clientIp(new Request('http://x', { headers: await headers() }));
  const lock = misses.blocked(ip);
  if (lock) return Response.json({ error: 'too many requests' }, { status: 429, headers: { 'retry-after': String(lock) } });
  misses.fail(ip);
  if (misses.blocked(ip) && !alerted.blocked(ip)) {
    alerted.fail(ip);
    audit('unauthorized_burst', { ip });
  }
  return Response.json({ error: 'unauthorized' }, { status: 401 });
}

export async function requireAdmin(): Promise<User | Response> {
  const u = await requireUser();
  if (u instanceof Response) return u;
  if (u.role !== 'admin' || !u.username) return Response.json({ error: 'admin only' }, { status: 403 });
  return u;
}

export async function gate(): Promise<Response | null> {
  const u = await requireUser();
  return u instanceof Response ? u : null;
}
