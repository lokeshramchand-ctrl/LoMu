import { related } from '@/server/catalog';
import { idParam, json } from '@/server/http';
export const dynamic = 'force-dynamic';
export const GET = async (_req: Request, ctx: { params: Promise<{ id: string }> }) => json(async () => related(await idParam(ctx)), 600);
