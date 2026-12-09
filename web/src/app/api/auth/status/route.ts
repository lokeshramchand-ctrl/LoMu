import { clientIp, guard, limiter, scaled } from '@/server/ratelimit';
import { keycloakEnabled, keycloakLabel } from '@/server/keycloak';
import { currentUser, hasOwner, isLocalMode, maxUsers, setupCode, userCount } from '@/server/auth';

export const dynamic = 'force-dynamic';

const byIp = limiter(scaled(120), 60_000);

export async function GET(req: Request) {
  const slow = guard(byIp, clientIp(req), 'status');
  if (slow) return slow;
  const user = await currentUser();
  return Response.json({
    setup: hasOwner(),
    user: user?.username ?? null,
    role: user?.role ?? null,
    needsCode: !hasOwner() && !!setupCode(),
    local: isLocalMode(),
    keycloak: keycloakEnabled() ? keycloakLabel() : null,
    ...(user ? { seats: maxUsers() - userCount(), lan: process.env.LOMU_LAN_ADDRESS || null } : {}),
  });
}
