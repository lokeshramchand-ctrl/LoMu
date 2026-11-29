import { readJson } from '@/server/body';
import { cookies } from 'next/headers';
import { audit } from '@/server/audit';
import { clientIp } from '@/server/ratelimit';
import { rotate, setAuthCookies } from '@/server/auth';

export async function POST(req: Request) {
  let refresh: string | undefined;
  try {
    const r = (await readJson(req))?.refresh;
    if (typeof r === 'string' && r.length <= 200) refresh = r;
  } catch {
  }
  // Only a refresh token sent in the body (native clients) gets the new tokens back in the body; a cookie caller gets cookies only.
  const fromBody = !!refresh;
  refresh ??= (await cookies()).get('lomu_rt')?.value;
  const t = refresh ? rotate(refresh, req.headers.get('x-lomu-device') ?? 'web') : null;
  if (!t) {
    if (refresh) audit('refresh_rejected', { ip: clientIp(req) });
    return Response.json({ error: 'invalid refresh token' }, { status: 401 });
  }
  await setAuthCookies(t);
  const { access, refresh: next, expiresIn } = t;
  return Response.json(fromBody ? { access, refresh: next, expiresIn } : { ok: true });
}
