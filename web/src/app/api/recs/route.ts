import { json } from '@/server/http';
import { hubRecs, lastHubRecs } from '@/server/hub';
import { optionalInt } from '@/server/input';
import { buildMixes, homeShelves } from '@/server/recs';

export const dynamic = 'force-dynamic';

export const GET = (req: Request) =>
  json(async (u) => {
    const tz = optionalInt(new URL(req.url).searchParams, 'tz', -840, 840);
    return homeShelves(u.id, (await hubRecs(tz)) ?? lastHubRecs(tz) ?? (await buildMixes(u.id, tz)));
  });
