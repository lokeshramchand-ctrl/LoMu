'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { stageArt } from '@/lib/artwork';
import type { Shelf, Track } from '@/lib/types';

const long = { staleTime: 10 * 60_000 };
export function hideBlocked(shelves: Shelf[], blocked: Record<string, unknown>, snoozed: Record<string, { until: number }> = {}, now = Date.now()): Shelf[] {
  if (!Object.keys(blocked).length && !Object.keys(snoozed).length) return shelves;
  const hidden = (i: Track) => i.artists.some((a) => blocked[a.name.toLowerCase()]) || (snoozed[i.id]?.until ?? 0) > now;
  return shelves.map((s) => ({ ...s, items: s.items.filter((i) => i.kind !== 'song' || !hidden(i)) })).filter((s) => s.items.length);
}
export const useRecs = (blocked: Record<string, unknown>, snoozed: Record<string, { until: number }> = {}) =>
  useQuery({ queryKey: ['recs'], queryFn: api.recs, staleTime: 3 * 60_000, select: (d) => hideBlocked(d, blocked, snoozed) });
export const useWrapped = (year: number | null) => useQuery({ queryKey: ['wrapped', year], queryFn: () => api.wrapped(year), staleTime: 5 * 60_000 });
export const useHome = () => useQuery({ queryKey: ['home'], queryFn: api.home, ...long });
export const useExplore = () => useQuery({ queryKey: ['explore'], queryFn: api.explore, ...long });
export const useMood = (b: string, p: string) => useQuery({ queryKey: ['mood', p], queryFn: () => api.mood(b, p), enabled: !!p, ...long });
export const useSearch = (q: string) => useQuery({ queryKey: ['search', q], queryFn: () => api.search(q), enabled: q.trim().length > 0, ...long });
export const useSuggest = (q: string) => useQuery({ queryKey: ['suggest', q], queryFn: () => api.suggest(q), enabled: q.trim().length > 1, staleTime: 60_000 });
export const useAlbum = (id: string) => useQuery({ queryKey: ['album', id], queryFn: () => api.album(id), ...long });
export const useArtist = (id: string, enrich = true) => useQuery({ queryKey: ['artist', id, enrich], queryFn: () => api.artist(id, enrich), ...long });
export const usePlaylist = (id: string) => useQuery({ queryKey: ['playlist', id], queryFn: () => api.playlist(id), ...long });
export const useLyrics = (t: Track | undefined) =>
  useQuery({ queryKey: ['lyrics', t?.id], queryFn: () => api.lyrics(t!), enabled: !!t, staleTime: Infinity });
export const useArt = (t: Track | undefined, on = true) =>
  useQuery({ queryKey: ['art', t?.id], queryFn: () => api.art(t!), enabled: !!t && on, staleTime: Infinity, gcTime: 30 * 60_000, retry: false });
export const useStageArt = (t: Track | undefined, on = true) => {
  const { data, isLoading } = useArt(t, on);
  return { hi: data?.base, cover: stageArt(t?.thumb, data?.base, isLoading) };
};
