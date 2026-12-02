import { json } from '@/server/http';
import { optionalInt } from '@/server/input';
import { buildMixes } from '@/server/recs';

export const dynamic = 'force-dynamic';

export const GET = (req: Request) => json(async (u) => buildMixes(u.id, optionalInt(new URL(req.url).searchParams, 'tz', -840, 840)));
