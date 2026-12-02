import { artist } from '@/server/catalog';
import { idParam, json } from '@/server/http';
export const dynamic = 'force-dynamic';
export const GET = async (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  json(async () => artist(await idParam(ctx), new URL(req.url).searchParams.get('enrich') !== '0'), 600);
