import { readJson } from '@/server/body';
import { bodyTokens, checkPassword, hasOwner, issueTokens, setAuthCookies } from '@/server/auth';
import { audit } from '@/server/audit';
import { clientIp, limiter } from '@/server/ratelimit';

const byIp = limiter(40, 10 * 60_000);
const byName = limiter(10, 10 * 60_000);

export async function POST(req: Request) {
  const ip = clientIp(req);
  try {
    const body = await readJson(req);
    const username = String(body?.username ?? '').trim().toLowerCase().slice(0, 64);
    const password = String(body?.password ?? '');
    const wait = Math.max(byIp.blocked(ip), byName.blocked(username));
    if (wait) {
      audit('login_throttled', { ip, user: username, wait });
      return Response.json({ error: 'too many attempts, try later' }, { status: 429, headers: { 'retry-after': String(wait) } });
    }
    const user = hasOwner() ? await checkPassword(username, password) : null;
    if (!user) {
      byIp.fail(ip);
      byName.fail(username);
      audit('login_failed', { ip, user: username, ua: (req.headers.get('user-agent') ?? '').slice(0, 120) });
      return Response.json({ error: 'wrong username or password' }, { status: 401 });
    }
    byIp.clear(ip);
    byName.clear(username);
    audit('login_ok', { ip, uid: user.id });
    const t = issueTokens(user, req.headers.get('x-lomu-device') ?? 'web');
    await setAuthCookies(t);
    return Response.json({ ...bodyTokens(req, t), user: user.username, role: user.role });
  } catch {
    return Response.json({ error: 'bad request' }, { status: 400 });
  }
}
