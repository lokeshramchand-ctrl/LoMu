import { api as authFetch } from './http';
import type { Wrapped } from './wrapped';
import { applyMode } from './worst';
import type { AlbumData, ArtistData, ExploreData, HomeData, Item, LyricsData, PlaylistData, SearchData, Shelf, Track } from './types';

async function get<T>(url: string): Promise<T> {
  const res = await authFetch(url);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
  return applyMode(await res.json());
}

const enc = encodeURIComponent;
export const api = {
  home: () => get<HomeData>('/api/home'),
  recs: () => get<Shelf[]>(`/api/recs?tz=${new Date().getTimezoneOffset()}`),
  explore: () => get<ExploreData>('/api/explore'),
  wrapped: (year: number | null) => get<{ wrapped: Wrapped | null }>(`/api/wrapped?year=${year ?? 'all'}&tz=${new Date().getTimezoneOffset()}`),
  mood: (browseId: string, params: string) => get<Shelf[]>(`/api/mood?browseId=${enc(browseId)}&params=${enc(params)}`),
  search: (q: string) => get<SearchData>(`/api/search?q=${enc(q)}`),
  suggest: (q: string) => get<{ queries: string[]; items: Item[] }>(`/api/suggest?q=${enc(q)}`),
  album: (id: string) => get<AlbumData>(`/api/album/${enc(id)}`),
  artist: (id: string, enrich = true) => get<ArtistData>(`/api/artist/${enc(id)}?enrich=${enrich ? 1 : 0}`),
  playlist: (id: string) => get<PlaylistData>(`/api/playlist/${enc(id)}`),
  nextUp: (id: string, recent: string[]) => get<Track[]>(`/api/recs/next?seed=${enc(id)}&recent=${enc(recent.join(','))}`),
  radio: (id: string) => get<Track[]>(`/api/radio/${enc(id)}`),
  track: (id: string) => get<Track | null>(`/api/track/${enc(id)}`),
  related: (id: string) => get<Shelf[]>(`/api/related/${enc(id)}`),
  art: (t: Track) =>
    get<{ base: string | null }>(
      `/api/art/${enc(t.id)}?title=${enc(t.title)}&artist=${enc(t.artists.map((a) => a.name).join(', '))}&album=${enc(t.album?.name ?? '')}&duration=${t.duration ?? ''}`,
    ),
  lyrics: (t: Track) =>
    get<LyricsData>(
      `/api/lyrics/${enc(t.id)}?title=${enc(t.title)}&artist=${enc(t.artists[0]?.name ?? '')}&album=${enc(t.album?.name ?? '')}&duration=${t.duration ?? ''}`,
    ),
};
