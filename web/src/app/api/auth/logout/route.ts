import { readJson } from '@/server/body';
import { cookies } from 'next/headers';
import { revokeDevices } from '@/server/connect';
import { clearAuthCookies, currentUser, refreshOwner, revokeUser } from '@/server/auth';

export async function POST(req: Request) {
  let uid = (await currentUser())?.id ?? null;
  if (uid === null) {
    let refresh: string | undefined;
    try {
      const r = (await readJson(req))?.refresh;
      if (typeof r === 'string' && r.length <= 200) refresh = r;
    } catch {
    }
    refresh ??= (await cookies()).get('lomu_rt')?.value;
    uid = refresh ? refreshOwner(refresh) : null;
  }
  if (uid !== null) {
    revokeUser(uid);
    revokeDevices(uid);
  }
  await clearAuthCookies();
  return Response.json({ ok: true });
}
