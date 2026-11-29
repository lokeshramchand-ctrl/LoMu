import { lyrics } from '@/server/catalog';
import { idParam, json } from '@/server/http';
import { number, param } from '@/server/input';
export const dynamic = 'force-dynamic';
export const GET = async (req: Request, ctx: { params: Promise<{ id: string }> }) =>
  json(async () => {
    const id = await idParam(ctx);
    const q = new URL(req.url).searchParams;
    return lyrics({
      id,
      title: param(q, 'title', 200),
      artist: param(q, 'artist', 200),
      album: param(q, 'album', 200) || undefined,
      duration: q.get('duration') ? Math.round(number(q.get('duration'), 'duration', 0, 86_400)) || undefined : undefined,
    });
  }, 3600);
