import { cookies } from 'next/headers';
import { audit } from '@/server/audit';
import { issueTokens, oidcUser, setAuthCookies } from '@/server/auth';
import { finishLogin, keycloakEnabled, type Pending } from '@/server/keycloak';
import { clientIp } from '@/server/ratelimit';
import { bounce, redirectUri } from '../redirect';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!keycloakEnabled()) return Response.json({ error: 'not found' }, { status: 404 });
  const jar = await cookies();
  const raw = jar.get('lomu_kc')?.value;
  jar.delete('lomu_kc');
  const q = new URL(req.url).searchParams;
  try {
    const pending = JSON.parse(raw ?? '') as Pending;
    const code = q.get('code');
    if (!code || !pending.state || q.get('state') !== pending.state) throw new Error('bad state');
    const claims = await finishLogin(code, pending, redirectUri(req));
    let user;
    try {
      user = oidcUser(claims.sub, claims.preferred_username ?? claims.email?.split('@')[0] ?? claims.name ?? '');
    } catch (e) {
      audit('login_failed', { ip: clientIp(req), via: 'keycloak', why: (e as Error).message.slice(0, 80) });
      return bounce(`/?sso=${encodeURIComponent((e as Error).message)}`);
    }
    audit('login_ok', { ip: clientIp(req), uid: user.id, via: 'keycloak' });
    await setAuthCookies(issueTokens(user, 'web'));
    return bounce('/');
  } catch (e) {
    audit('login_failed', { ip: clientIp(req), via: 'keycloak', why: e instanceof Error ? e.message.slice(0, 80) : 'error' });
    return bounce('/?sso=failed');
  }
}
