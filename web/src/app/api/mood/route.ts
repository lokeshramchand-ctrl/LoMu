import { moodPlaylists } from '@/server/catalog';
import { json } from '@/server/http';
import { match, param } from '@/server/input';
export const dynamic = 'force-dynamic';
export const GET = (req: Request) =>
  json(async () => {
    const q = new URL(req.url).searchParams;
    return moodPlaylists(match(param(q, 'browseId', 100, 'FEmusic_moods_and_genres_category'), 'browseId', /^[\w-]{1,100}$/), match(param(q, 'params', 500), 'params', /^[\w%=+/.-]{0,500}$/));
  }, 1800);
