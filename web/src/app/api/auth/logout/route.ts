import { readJson } from '@/server/body';
import { cookies } from 'next/headers';
import { clearAuthCookies, endSession } from '@/server/auth';

export async function POST(req: Request) {
  let refresh: string | undefined;
  try {
    const r = (await readJson(req))?.refresh;
    if (typeof r === 'string' && r.length <= 200) refresh = r;
  } catch {
  }
  refresh ??= (await cookies()).get('lomu_rt')?.value;
  if (refresh) endSession(refresh);
  await clearAuthCookies();
  return Response.json({ ok: true });
}
