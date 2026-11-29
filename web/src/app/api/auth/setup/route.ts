import { readJson } from '@/server/body';
import { bodyTokens, createOwner, issueTokens, setAuthCookies } from '@/server/auth';
import crypto from 'node:crypto';
import { audit } from '@/server/audit';
import { clientIp, limiter } from '@/server/ratelimit';

const attempts = limiter(10, 10 * 60_000);

export async function POST(req: Request) {
  const ip = clientIp(req);
  const wait = attempts.blocked(ip);
  if (wait) {
    audit('setup_throttled', { ip, wait });
    return Response.json({ error: 'too many attempts, try later' }, { status: 429, headers: { 'retry-after': String(wait) } });
  }
  try {
    const { username, password, code } = await readJson(req);
    const need = process.env.LOMU_SETUP_CODE;
    const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
    if (need && !same(String(code ?? ''), need)) {
      attempts.fail(ip);
      audit('setup_wrong_code', { ip });
      throw new Error('wrong setup code');
    }
    const user = createOwner(String(username ?? ''), String(password ?? ''));
    audit('setup_ok', { ip, uid: user.id });
    const t = issueTokens(user, req.headers.get('x-lomu-device') ?? 'web');
    await setAuthCookies(t);
    return Response.json({ ...bodyTokens(req, t), user: user.username, role: user.role });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'failed' }, { status: 400 });
  }
}
