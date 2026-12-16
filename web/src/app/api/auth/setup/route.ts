import { readJson } from '@/server/body';
import { bodyTokens, createOwner, issueTokens, setAuthCookies, setupCode } from '@/server/auth';
import crypto from 'node:crypto';
import { audit } from '@/server/audit';
import { object, secret, text } from '@/server/input';
import { clientIp, limiter } from '@/server/ratelimit';

const attempts = limiter(10, 10 * 60_000);

export async function POST(req: Request) {
  const ip = clientIp(req);
  try {
    const body = object(await readJson(req), 'body');
    const wait = attempts.blocked(ip);
    if (wait) {
      audit('setup_throttled', { ip, wait });
      return Response.json({ error: 'too many attempts, try later' }, { status: 429, headers: { 'retry-after': String(wait) } });
    }
    const username = text(body.username, 'username', 64);
    const password = secret(body.password, 'password', 1000);
    const code = body.code === undefined ? '' : secret(body.code, 'code', 200);
    const need = setupCode();
    const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
    if (need && !same(code, need)) {
      attempts.fail(ip);
      audit('setup_wrong_code', { ip });
      throw new Error('wrong setup code');
    }
    const user = await createOwner(username, password);
    audit('setup_ok', { ip, uid: user.id });
    const t = issueTokens(user, req.headers.get('x-lomu-device') ?? 'web');
    await setAuthCookies(t);
    return Response.json({ ...bodyTokens(req, t), user: user.username, role: user.role });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'failed' }, { status: 400 });
  }
}
