import { readJson } from '@/server/body';
import { bodyTokens, checkPassword, issueTokens, requireUser, setAuthCookies, setPassword } from '@/server/auth';
import { audit } from '@/server/audit';
import { revokeDevices } from '@/server/connect';
import { object, secret } from '@/server/input';
import { limiter } from '@/server/ratelimit';

const tries = limiter(8, 10 * 60_000);

export async function POST(req: Request) {
  const me = await requireUser();
  if (me instanceof Response) return me;
  if (!me.username) return Response.json({ error: 'no account yet' }, { status: 400 });
  if (tries.blocked(String(me.id))) {
    audit('password_throttled', { uid: me.id });
    return Response.json({ error: 'too many attempts, try later' }, { status: 429 });
  }
  try {
    const body = object(await readJson(req), 'body');
    const current = secret(body.current, 'current password', 1000);
    const next = secret(body.next, 'new password', 1000);
    if (tries.take(String(me.id))) return Response.json({ error: 'too many attempts, try later' }, { status: 429 });
    if (!(await checkPassword(me.username, current))) {
      audit('password_change_failed', { uid: me.id });
      return Response.json({ error: 'current password is wrong' }, { status: 401 });
    }
    tries.clear(String(me.id));
    await setPassword(me.id, next);
    revokeDevices(me.id);
    audit('password_changed', { uid: me.id });
    const t = issueTokens(me, req.headers.get('x-lomu-device') ?? 'web');
    await setAuthCookies(t);
    return Response.json({ ok: true, ...bodyTokens(req, t) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'failed' }, { status: 400 });
  }
}
