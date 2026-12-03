import { artwork } from '@/server/artwork';
import { idParam, json } from '@/server/http';
import { number, param } from '@/server/input';
export const dynamic = 'force-dynamic';
export const GET = async (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  json(async () => {
    const id = await idParam(ctx);
    const q = new URL(req.url).searchParams;
    const base = await artwork(id, {
      title: param(q, 'title', 200),
      artist: param(q, 'artist', 200),
      album: param(q, 'album', 200) || undefined,
      duration: q.get('duration') ? Math.round(number(q.get('duration'), 'duration', 0, 86_400)) || undefined : undefined,
    });
    return { base };
  }, 86_400);
