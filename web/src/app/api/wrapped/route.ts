import { json } from '@/server/http';
import { int, optionalInt } from '@/server/input';
import { all } from '@/server/sync';
import { buildWrapped, type WrappedPlay } from '@/lib/wrapped';

export const dynamic = 'force-dynamic';

export const GET = (req: Request) => {
  const q = new URL(req.url).searchParams;
  return json(async (u) => {
    const y = q.get('year');
    const year = y === null || y === 'all' ? null : int(y, 'year', 1970, 2100);
    const tz = optionalInt(q, 'tz', -840, 840) ?? 0;
    const plays = all(u.id, 'play', 40000).map((r) => r.value as WrappedPlay);
    return { wrapped: buildWrapped(plays, year, tz) };
  });
};
