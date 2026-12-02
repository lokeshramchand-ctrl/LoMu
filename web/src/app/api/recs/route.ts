import { json } from '@/server/http';
import { hubRecs } from '@/server/hub';
import { optionalInt } from '@/server/input';
import { buildMixes } from '@/server/recs';

export const dynamic = 'force-dynamic';

// Signed in to a home server, the account's mixes come from there (its full history); local mixes are the offline fallback.
export const GET = (req: Request) =>
  json(async (u) => {
    const tz = optionalInt(new URL(req.url).searchParams, 'tz', -840, 840);
    return (await hubRecs(tz)) ?? buildMixes(u.id, tz);
  });
