import { suggestions } from '@/server/catalog';
import { json } from '@/server/http';
import { param } from '@/server/input';
export const dynamic = 'force-dynamic';
export const GET = (req: Request) => json(async () => suggestions(param(new URL(req.url).searchParams, 'q', 200)), 300, 'suggest');
