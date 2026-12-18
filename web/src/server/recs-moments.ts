import type { ExploreData, Shelf, Track } from '@/lib/types';
import { blockedTrack, dailyMix, diversify, explain, pickWeighted, rankCandidates, seeded, type Affinity, type MixOptions, type ThemedMix } from './recs-core.ts';
import { spread } from './recs-spread.ts';

// Moments: mood mixes found in the listener's own titles, songs loved long ago, and the starter shelves for new accounts.

export type Mood = { id: string; title: string; subtitle: string; re: RegExp };
export const MOODS: Mood[] = [
  { id: 'slowed', title: 'Slowed & Reverb', subtitle: 'Slowed, reverb and lo-fi', re: /slowed|reverb|lo-?fi|sped up|nightcore|8d audio/i },
  { id: 'acoustic', title: 'Unplugged & Acoustic', subtitle: 'Stripped back, unplugged and covers', re: /unplugged|acoustic|stripped|reprise|coke studio|\bcover\b|session/i },
  { id: 'instrumental', title: 'Instrumentals & Themes', subtitle: 'Themes, BGM and instrumentals', re: /instrumental|\bbgm\b|\btheme\b|background score|\bost\b|piano version/i },
];

export type MoodPlan = { mood: Mood; seeds: Track[]; familiar: Track[] };

export function moodPlan(aff: Affinity): MoodPlan[] {
  return MOODS.map((mood) => {
    const familiar = aff.positives.filter((t) => mood.re.test(t.title));
    return { mood, seeds: familiar.slice(0, 3), familiar };
  }).filter((m) => m.familiar.length >= 8);
}

export function moodMixes(aff: Affinity, plan: MoodPlan[], cands: Map<string, Track[]>, day: string, size = 30, opts: MixOptions = {}): ThemedMix[] {
  const out: ThemedMix[] = [];
  for (const { mood, seeds, familiar } of plan) {
    const all = rankCandidates(seeds, cands, aff, opts.adjust);
    const matching = all.filter((t) => mood.re.test(t.title));
    const ranked = matching.length >= 8 ? matching : all;
    const items = dailyMix(aff, ranked, day, size, { ...opts, salt: 'm:' + mood.id, familiar, known: aff.knownArtists }).map((t) => ({
      ...t,
      why: mood.re.test(t.title) && (aff.trackScore.get(t.id) ?? 0) > 0 ? `From your ${mood.title.toLowerCase()} listening` : explain(t, aff, cands, seeds),
    }));
    if (items.length >= 10) out.push({ title: mood.title, subtitle: mood.subtitle, items });
  }
  return out;
}

const MONTH3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function repeatRewind(aff: Affinity, week: string, size = 40): Track[] {
  if (aff.rewind.length < 10) return [];
  const rnd = seeded('rw:' + week);
  const byTrack = new Map(aff.rewind.map((r) => [r.track.id, r]));
  const pool = diversify(aff.rewind.map((r) => r.track), 2);
  return pickWeighted(pool, size, rnd).map((t) => {
    const r = byTrack.get(t.id)!;
    const d = new Date(r.last);
    return { ...t, via: 'rewind' as const, why: `You played this ${r.plays} times, last in ${MONTH3[d.getMonth()]} ${d.getFullYear()}` };
  });
}

export const FORGOTTEN = { idleDays: 30, minFinishes: 3, pool: 120, min: 10 };

export function forgottenFavorites(aff: Affinity, now: number, day: string, size = 30, exclude: Set<string> = new Set()): Track[] {
  const pool = aff.positives
    .filter((t) => aff.heavilyPlayed.has(t.id) && !aff.skipped.has(t.id) && !exclude.has(t.id) && now - (aff.lastPlayed.get(t.id) ?? now) > FORGOTTEN.idleDays * 86_400_000)
    .slice(0, FORGOTTEN.pool);
  if (pool.length < FORGOTTEN.min) return [];
  const picked = spread(pickWeighted(pool, pool.length, seeded('ff:' + day))).slice(0, size);
  return picked.map((t) => {
    const d = new Date(aff.lastPlayed.get(t.id)!);
    return { ...t, via: 'rewind' as const, why: `A favourite you last played in ${MONTH3[d.getMonth()]} ${d.getFullYear()}` };
  });
}

export const COLD_PLAYS = 25;

export function coldShelves(ex: ExploreData, aff: { blocked: Set<string> }, size = 20): Shelf[] {
  const out: Shelf[] = [];
  const trending = ex.trending.filter((t) => !blockedTrack(aff, t)).slice(0, size);
  if (trending.length) out.push({ title: 'Trending now', subtitle: 'To get you started while LoMu learns your taste', items: trending });
  if (ex.newReleases.length) out.push({ title: 'New releases', items: ex.newReleases.slice(0, size) });
  for (const shelf of ex.shelves.slice(0, 2)) {
    const items = shelf.items.filter((i) => i.kind !== 'song' || !blockedTrack(aff, i)).slice(0, size);
    if (items.length >= 3) out.push({ title: shelf.title, subtitle: shelf.subtitle, items });
  }
  return out;
}
