import 'server-only';
import { cached, readStale } from './yt';
import { limiter } from './ratelimit';
import { cleanTitle, pickArtwork, type ArtQuery } from '@/lib/artwork';

// The iTunes Search API allows about 20 calls a minute per IP; stay under it for the whole server.
const apple = limiter(15, 60_000);
const DAY = 86_400_000;

// A found cover never changes, so it is kept for good; a miss is retried after a day.
export function artwork(id: string, q: ArtQuery): Promise<string | null> {
  const key = `art:${id}`;
  const saved = readStale<string | null>(key);
  if (saved) return Promise.resolve(saved);
  return cached(key, DAY, async () => {
    if (apple.take('itunes')) throw new Error('Cover lookups are busy, try again shortly');
    const term = `${cleanTitle(q.title)} ${q.artist.split(',')[0]}`.trim();
    const res = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term, entity: 'song', limit: '15' })}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(`Cover lookup failed (${res.status})`);
    const body = (await res.json()) as { results?: unknown[] };
    return pickArtwork((body.results ?? []) as Parameters<typeof pickArtwork>[0], q);
  });
}
