import { cookies } from 'next/headers';
import { secureCookies } from '@/server/auth';
import { keycloakEnabled, startLogin } from '@/server/keycloak';
import { clientIp, guard, limiter } from '@/server/ratelimit';
import { bounce, redirectUri } from '../redirect';

export const dynamic = 'force-dynamic';

const byIp = limiter(30, 10 * 60_000);

export async function GET(req: Request) {
  if (!keycloakEnabled()) return Response.json({ error: 'not found' }, { status: 404 });
  const slow = guard(byIp, clientIp(req), 'sso');
  if (slow) return slow;
  byIp.fail(clientIp(req));
  try {
    const { url, pending } = await startLogin(redirectUri(req));
    (await cookies()).set('lomu_kc', JSON.stringify(pending), { httpOnly: true, sameSite: 'lax', path: '/api/auth/keycloak', secure: await secureCookies(), maxAge: 600 });
    return bounce(url);
  } catch {
    return bounce('/?sso=failed');
  }
}
