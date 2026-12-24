export type AppleSong = { trackName?: string; artistName?: string; collectionName?: string; trackTimeMillis?: number; artworkUrl100?: string };
export type ArtQuery = { title: string; artist: string; album?: string; duration?: number };

const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
const words = (s: string) => fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// "Song (feat. X) [Official Video] - Remastered 2011" -> "song"
export const cleanTitle = (s: string) =>
  words(
    s
      .replace(/\s*[([][^)\]]*[)\]]/g, '')
      .replace(/\s+[-–—|]\s+.*$/, ''),
  );

const LIVE = /\blive\b|unplugged|acoustic|remix|instrumental|karaoke|slowed|reverb|sped up|lo-?fi|\bflip\b|mashup|nightcore|\b8d\b/;
const COMPILATION = /\bhits\b|best of|greatest|collection|essentials|top \d+/;

// Returns the artwork base (everything before the size suffix) of the confident match, or null.
export function pickArtwork(results: AppleSong[], q: ArtQuery): string | null {
  const title = cleanTitle(q.title);
  const artists = q.artist.split(/,|&| x | and | feat\.? | ft\.? /i).map(words).filter(Boolean);
  const album = q.album ? cleanTitle(q.album) : '';
  const wantVariant = LIVE.test(fold(q.title));
  if (!title || !artists.length) return null;

  let best: { score: number; art: string } | null = null;
  for (const r of results) {
    if (!r.artworkUrl100 || !r.trackName || !r.artistName) continue;
    const t = cleanTitle(r.trackName);
    const a = words(r.artistName);
    if (t !== title) continue;
    if (!artists.some((x) => a.includes(x) || x.includes(a))) continue;
    let score = 0;
    if (words(r.trackName) === words(q.title)) score += 3;
    if (COMPILATION.test(fold(r.collectionName ?? ''))) score -= 1;
    if (album && cleanTitle(r.collectionName ?? '') === album) score += 4;
    if (q.duration && r.trackTimeMillis && Math.abs(r.trackTimeMillis / 1000 - q.duration) <= 3) score += 2;
    if (LIVE.test(fold(`${r.trackName} ${r.collectionName ?? ''}`)) !== wantVariant) score -= 3;
    if (!best || score > best.score) best = { score, art: r.artworkUrl100.replace(/\/[^/]+$/, '') };
  }
  return best && best.score >= -1 ? best.art : null;
}

// Apple serves min(requested, source) pixels, so asking for more than the source is safe.
export const appleArt = (base: string, px: number) => `${base}/${px}x${px}bb.jpg`;

// Google artwork accepts any size up to its original upload.
export const googleArt = (url: string | undefined, px: number) =>
  url && /googleusercontent\.com|ggpht\.com/.test(url) ? `${url.split('=')[0]}=w${px}-h${px}-l90-rj` : url;

export const stageArt = (thumb: string | undefined, base: string | null | undefined, loading: boolean) => {
  if (!thumb?.includes('i.ytimg.com')) return thumb;
  if (base) return appleArt(base, 200);
  return loading ? undefined : thumb;
};
