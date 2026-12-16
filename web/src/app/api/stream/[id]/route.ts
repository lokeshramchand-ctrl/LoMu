import { proxyAudio, warmAudio, type Codec } from '@/server/stream';
import { idParam } from '@/server/http';
import { requireUser } from '@/server/auth';
import { cachedFile, maybeFill, serveFile } from '@/server/audiocache';
export const dynamic = 'force-dynamic';
export const GET = async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser();
  if (user instanceof Response) return user;
  let id: string;
  try {
    id = await idParam(ctx);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
  const codec: Codec = new URL(req.url).searchParams.get('codec') === 'aac' ? 'aac' : 'opus';
  try {
    if (new URL(req.url).searchParams.get('warm')) {
      if (cachedFile(id, codec)) return new Response(null, { status: 204 });
      await warmAudio(id, codec);
      return new Response(null, { status: 204 });
    }
    const file = cachedFile(id, codec);
    const disk = file && serveFile(file, codec, req.headers.get('range'));
    if (disk) return disk;
    maybeFill(id, codec, String(user.id));
    return await proxyAudio(id, codec, req.headers.get('range'), req.signal);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[stream]', id, message);
    return new Response('stream unavailable', { status: 502 });
  }
};
