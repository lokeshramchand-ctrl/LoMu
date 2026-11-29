import { clientIp, guard, limiter, scaled } from '@/server/ratelimit';
import { currentUser, hasOwner, isLocalMode, maxUsers, userCount } from '@/server/auth';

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
    needsCode: !hasOwner() && !!process.env.LOMU_SETUP_CODE,
    local: isLocalMode(),
    ...(user ? { seats: maxUsers() - userCount(), lan: process.env.LOMU_LAN_ADDRESS || null } : {}),
  });
}
