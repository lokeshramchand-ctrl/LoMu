import { json } from '@/server/http';
import { audioCacheEnabled, download, savedCount } from '@/server/audiocache';
import { readJson } from '@/server/body';
import { BadInput, VIDEO_ID, list, object } from '@/server/input';

export const dynamic = 'force-dynamic';

const MAX_IDS = 500;

export function GET(req: Request) {
  return json(async () => ({ enabled: audioCacheEnabled(), saved: savedCount(list(new URL(req.url).searchParams.get('ids'), 'ids', MAX_IDS, VIDEO_ID), 'opus') }));
}

export function POST(req: Request) {
  return json(async () => {
    const body = object(await readJson(req, 100_000).catch(() => { throw new BadInput('body must be JSON under 100 KB'); }), 'body');
    return { queued: download(list(body.ids, 'ids', MAX_IDS, VIDEO_ID), 'opus') };
  });
}
