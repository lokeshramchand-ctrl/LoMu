import type { Shelf, Track, RecVia } from '@/lib/types';
import { signalModel, type SignalModel } from './recs-signals.ts';

// src, dev and origin are optional: plays recorded before they existed have none, and score as before.
export type PlayDoc = { track: Track; at: number; playedMs: number; completed: boolean; skipped: boolean; src?: string; dev?: string; origin?: string };
export type LikeDoc = { track: Track; at: number };

export type Affinity = {
  trackScore: Map<string, number>;
  artistScore: Map<string, number>;
  topTracks: Track[];
  onRepeat: Track[];
  heavilyPlayed: Set<string>;
  skipped: Set<string>;
  knownArtists: Set<string>;
  playCount: number;
  completedPlays: number;
  favorites: Track[];
  positives: Track[];
  rewind: { track: Track; plays: number; last: number }[];
  blocked: Set<string>;
  lastPlayed: Map<string, number>;
  signals: SignalModel;
};

const DAY = 86_400_000;
const decay = (ageMs: number, halfLifeDays: number) => Math.pow(0.5, Math.max(0, ageMs) / DAY / halfLifeDays);
const name = (t: Track) => t.artists[0]?.name.toLowerCase() ?? '';

export const isNewArtist = (aff: { artistScore: Map<string, number> }, t: Track) => t.artists.length > 0 && t.artists.every((a) => !aff.artistScore.has(a.name.toLowerCase()));

export const blockedTrack = (aff: { blocked: Set<string> }, t: Track) => t.artists.some((a) => aff.blocked.has(a.name.toLowerCase()));

export type Tuning = { shortDays: number; midDays: number; longDays: number; midWeight: number; longWeight: number; skipPenalty: number; likeWeight: number; likeDays: number; artistShare: number };

export const TUNING: Tuning = { shortDays: 14, midDays: 150, longDays: 700, midWeight: 0.25, longWeight: 0.1, skipPenalty: 1.2, likeWeight: 3, likeDays: 90, artistShare: 0.5 };

// Weighted skips in the last three weeks at or above this keep a song out of recommendations. One skip inside the
// listener's own album or library never reaches it (see recs-signals); one skip of a recommendation does, unless this
// listener skips so many recommendations that one more says little. Plays without a source count 1, as before.
const SKIP_BAN = 0.75;

export function affinity(plays: PlayDoc[], likes: LikeDoc[], now: number, blocked: Set<string> = new Set(), tune: Tuning = TUNING, model: SignalModel = signalModel(plays, now)): Affinity {
  const trackScore = new Map<string, number>();
  const artistScore = new Map<string, number>();
  const byId = new Map<string, Track>();
  const completions = new Map<string, number>();
  const recentSkips = new Map<string, number>();
  const monthPlays = new Map<string, number>();
  const lastPlayed = new Map<string, number>();
  const likedIds = new Set(likes.map((l) => l.track.id));

  const add = (t: Track, w: number) => {
    byId.set(t.id, t);
    trackScore.set(t.id, (trackScore.get(t.id) ?? 0) + w);
    for (const a of t.artists) artistScore.set(a.name.toLowerCase(), (artistScore.get(a.name.toLowerCase()) ?? 0) + w * tune.artistShare);
  };

  for (const p of plays) {
    const age = now - p.at;
    const d = decay(age, tune.shortDays);
    const w = model.weight(p);
    lastPlayed.set(p.track.id, Math.max(lastPlayed.get(p.track.id) ?? 0, p.at));
    if (p.completed) {
      add(p.track, w.finish * (d + tune.midWeight * decay(age, tune.midDays) + tune.longWeight * decay(age, tune.longDays)));
      completions.set(p.track.id, (completions.get(p.track.id) ?? 0) + 1);
      if (age < 30 * DAY) monthPlays.set(p.track.id, (monthPlays.get(p.track.id) ?? 0) + 1);
    } else if (p.skipped) {
      add(p.track, -tune.skipPenalty * w.skip * d);
      if (age < 21 * DAY) recentSkips.set(p.track.id, (recentSkips.get(p.track.id) ?? 0) + w.skip);
    } else {
      const dur = (p.track.duration ?? 0) * 1000;
      add(p.track, w.finish * (dur > 0 ? Math.min(0.7, Math.max(0.1, (p.playedMs / dur) * 0.8)) : 0.3) * d);
    }
  }
  for (const l of likes) add(l.track, tune.likeWeight * decay(now - l.at, tune.likeDays));

  const ok = (id: string) => !blockedTrack({ blocked }, byId.get(id)!);
  const ranked = [...trackScore.entries()].filter(([id, s]) => s > 0 && ok(id)).sort((a, b) => b[1] - a[1]);
  const bestByLead = new Map<string, string>();
  for (const [id] of ranked) {
    const a = name(byId.get(id)!);
    if (a && !bestByLead.has(a)) bestByLead.set(a, id);
  }
  const picked: string[] = [];
  const perArtist = new Map<string, number>();
  const pick = (id: string) => {
    const a = name(byId.get(id)!);
    if (picked.includes(id) || (perArtist.get(a) ?? 0) >= 2) return;
    picked.push(id);
    perArtist.set(a, (perArtist.get(a) ?? 0) + 1);
  };
  for (const [a] of [...artistScore.entries()].filter(([, s]) => s > 0).sort((x, y) => y[1] - x[1])) {
    const id = bestByLead.get(a);
    if (id) pick(id);
    if (picked.length >= 12) break;
  }
  for (const [id] of ranked) {
    if (picked.length >= 20) break;
    pick(id);
  }
  const topTracks: Track[] = picked.sort((x, y) => (trackScore.get(y) ?? 0) - (trackScore.get(x) ?? 0)).map((id) => byId.get(id)!);

  const onRepeat = [...monthPlays.entries()]
    .filter(([id]) => ok(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 50)
    .map(([id]) => byId.get(id)!);

  const favorites = ranked.slice(0, 80).map(([id]) => byId.get(id)!);
  const rewind = [...completions.entries()]
    .filter(([id, n]) => n >= 3 && ok(id) && !recentSkips.has(id) && now - (lastPlayed.get(id) ?? now) > 45 * DAY)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 80)
    .map(([id, n]) => ({ track: byId.get(id)!, plays: n, last: lastPlayed.get(id)! }));

  return {
    trackScore,
    favorites,
    artistScore,
    topTracks,
    onRepeat,
    heavilyPlayed: new Set([...completions].filter(([, n]) => n >= 3).map(([id]) => id)),
    skipped: new Set([...recentSkips].filter(([id, n]) => n >= SKIP_BAN && !likedIds.has(id)).map(([id]) => id)),
    knownArtists: new Set([...artistScore].filter(([, s]) => s > 0).map(([a]) => a)),
    playCount: plays.length,
    completedPlays: [...completions.values()].reduce((a, b) => a + b, 0),
    positives: ranked.slice(0, 5000).map(([id]) => byId.get(id)!),
    rewind,
    blocked,
    lastPlayed,
    signals: model,
  };
}

// adjust: an extra factor per candidate, such as the discount for a song shown in many mixes and never played.
export function rankCandidates(seeds: Track[], cands: Map<string, Track[]>, aff: Affinity, adjust?: (t: Track) => number): Track[] {
  const score = new Map<string, number>();
  const byId = new Map<string, Track>();
  const seedIds = new Set(seeds.map((s) => s.id));
  seeds.forEach((seed, si) => {
    const seedWeight = 1 / (1 + si * 0.25);
    (cands.get(seed.id) ?? []).forEach((t, rank, list) => {
      if (seedIds.has(t.id) || aff.skipped.has(t.id) || aff.heavilyPlayed.has(t.id) || blockedTrack(aff, t)) return;
      byId.set(t.id, t);
      const positional = 1 - (rank / Math.max(1, list.length)) * 0.5;
      score.set(t.id, (score.get(t.id) ?? 0) + seedWeight * positional);
    });
  });
  for (const [id, s] of score) {
    const t = byId.get(id)!;
    const artistBoost = Math.min(1, Math.max(0, ...t.artists.map((a) => aff.artistScore.get(a.name.toLowerCase()) ?? 0)) / 5);
    score.set(id, s * (1 + 0.3 * artistBoost) * (adjust ? adjust(t) : 1));
  }
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => byId.get(id)!);
}

export function diversify(list: Track[], cap: number): Track[] {
  const seen = new Map<string, number>();
  const out: Track[] = [];
  for (const t of list) {
    const a = name(t);
    const n = seen.get(a) ?? 0;
    if (a && n >= cap) continue;
    seen.set(a, n + 1);
    out.push(t);
  }
  return out;
}

export const SPREAD = { perWindow: 2, window: 20 };

export function fits(out: Track[], t: Track, perWindow = SPREAD.perWindow, window = SPREAD.window): boolean {
  const a = name(t);
  if (!a || !out.length) return true;
  if (name(out[out.length - 1]) === a) return false;
  let n = 0;
  for (let i = Math.max(0, out.length - window + 1); i < out.length; i++) if (name(out[i]) === a) n++;
  return n < perWindow;
}

export function spread<T extends Track>(list: T[], perWindow = SPREAD.perWindow, window = SPREAD.window): T[] {
  const left = [...list];
  const out: T[] = [];
  for (;;) {
    const i = left.findIndex((t) => fits(out, t, perWindow, window));
    if (i < 0) return out;
    out.push(left.splice(i, 1)[0]);
  }
}

export function rerank(shelves: Shelf[], aff: { skipped: Set<string>; blocked: Set<string> }, liked: Set<string>, snoozed: Set<string>): Shelf[] {
  const out: Shelf[] = [];
  for (const s of shelves) {
    const items = s.items.filter((i) => i.kind !== 'song' || !(aff.skipped.has(i.id) || snoozed.has(i.id) || blockedTrack(aff, i)));
    const songs = items.filter((i): i is Track => i.kind === 'song');
    if (songs.length !== items.length || songs.every((t) => t.via === 'repeat')) {
      if (items.length) out.push({ ...s, items });
      continue;
    }
    const ranked = songs.map((t, i) => ({ t, k: (1 - (0.5 * i) / songs.length) * (liked.has(t.id) ? 1.5 : 1) })).sort((a, b) => b.k - a.k);
    const kept = spread(ranked.map((x) => x.t));
    if (kept.length) out.push({ ...s, items: kept });
  }
  return out;
}

export const dayKey = (now: number, tz?: number) => {
  if (tz !== undefined) return new Date(now - tz * 60_000).toISOString().slice(0, 10);
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function seeded(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353), (h = (h << 13) | (h >>> 19));
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A random draw that still favours the top of the list: the higher a song ranks, the likelier it is picked.
export function pickWeighted<T>(list: T[], n: number, rnd: () => number): T[] {
  const pool = list.map((t, i) => ({ t, k: Math.pow(rnd(), 1 / (1 + 1.5 / (1 + i * 0.15))) }));
  return pool.sort((a, b) => b.k - a.k).slice(0, n).map((x) => x.t);
}

// Moves songs the adjust factor marks down (shown often, never played) later in a list that is otherwise kept in order.
const reorder = (list: Track[], adjust?: (t: Track) => number) =>
  adjust ? list.map((t, i) => ({ t, k: adjust(t) / (1 + i * 0.15) })).sort((a, b) => b.k - a.k).map((x) => x.t) : list;

// The share of a mix given to your favourites, to new songs by artists you know, and to artists new to you.
export type Shares = { familiar: number; deep: number; discovery: number };
export const DEFAULT_SHARES: Shares = { familiar: 0.4, deep: 0.4, discovery: 0.2 };
export type MixOptions = { shares?: Shares; adjust?: (t: Track) => number };

export type MixScope = MixOptions & {
  salt?: string;
  familiar?: Track[];
  known?: Set<string>;
  exclude?: Set<string>;
};

const BUCKETS = ['familiar', 'deep', 'discovery'] as const;

export function dailyMix(aff: Affinity, ranked: Track[], day: string, size = 40, scope: MixScope = {}): Track[] {
  const rnd = seeded('mix:' + day + (scope.salt ?? ''));
  const shares = scope.shares ?? DEFAULT_SHARES;
  const ex = scope.exclude;
  const bad = (t: Track) => aff.skipped.has(t.id) || !!ex?.has(t.id) || blockedTrack(aff, t);
  const knownSet = scope.known ?? aff.knownArtists;
  const isKnown = (t: Track) => t.artists.some((a) => knownSet.has(a.name.toLowerCase()));
  const isNew = (t: Track) => isNewArtist(aff, t);
  const familiar = pickWeighted(reorder((scope.familiar ?? aff.favorites).filter((t) => !bad(t)), scope.adjust), Math.round(size * shares.familiar), rnd);
  const fresh = ranked.filter((t) => !bad(t));
  const used = new Set(familiar.map((t) => t.id));
  const take = (src: Track[], n: number) => {
    const out: Track[] = [];
    for (const t of pickWeighted(src.filter((x) => !used.has(x.id)), n * 2, rnd)) {
      if (out.length >= n) break;
      used.add(t.id);
      out.push(t);
    }
    return out;
  };
  const deep = take(fresh.filter(isKnown), Math.round(size * shares.deep));
  const disc = take(fresh.filter((t) => !isKnown(t) && isNew(t)), Math.round(size * shares.discovery));
  const spill = take(fresh, size);

  // Smooth weighted round-robin: each bucket earns its share of a slot per step and the richest one plays next, so the
  // default 40/40/20 comes out as F K D F K F K D... and other shares interleave just as evenly. No artist plays twice in a row.
  const q: Record<(typeof BUCKETS)[number] | 'spill', Track[]> = { familiar, deep, discovery: disc, spill };
  const credit = { familiar: 0, deep: 0, discovery: 0 };
  const out: Track[] = [];
  const total = familiar.length + deep.length + disc.length + spill.length;
  for (let i = 0; out.length < size && out.length < total && i < size * 4; i++) {
    for (const b of BUCKETS) credit[b] += shares[b];
    const order = [...BUCKETS].sort((a, b) => credit[b] - credit[a]);
    for (const k of [...order, 'spill'] as const) {
      const idx = q[k].findIndex((t) => fits(out, t));
      if (idx < 0) continue;
      const t = q[k].splice(idx, 1)[0];
      const via: RecVia = k === 'spill' ? (isNew(t) ? 'discovery' : 'deep') : k;
      if (k !== 'spill') credit[k] -= 1;
      out.push({ ...t, via });
      break;
    }
  }
  return out;
}

export function clusterSeeds(seeds: Track[], cands: Map<string, Track[]>, k = 5): Track[][] {
  type C = { seeds: Track[]; ids: Set<string>; artists: Set<string> };
  const cs: C[] = seeds.map((s) => ({
    seeds: [s],
    ids: new Set((cands.get(s.id) ?? []).map((t) => t.id)),
    artists: new Set(s.artists.map((a) => a.name.toLowerCase())),
  }));
  const sim = (a: C, b: C) => {
    const same = [...a.artists].some((x) => b.artists.has(x));
    let n = 0;
    for (const id of a.ids) if (b.ids.has(id)) n++;
    const overlap = n / Math.max(1, Math.min(a.ids.size, b.ids.size));
    return ((same ? 2 : 0) + overlap) / (1 + 0.15 * (a.seeds.length + b.seeds.length));
  };
  while (cs.length > k) {
    let bi = 0, bj = 1, best = -1;
    for (let i = 0; i < cs.length; i++)
      for (let j = i + 1; j < cs.length; j++) {
        const s = sim(cs[i], cs[j]);
        if (s > best) (best = s), (bi = i), (bj = j);
      }
    const a = cs[bi], b = cs.splice(bj, 1)[0];
    a.seeds.push(...b.seeds);
    b.ids.forEach((x) => a.ids.add(x));
    b.artists.forEach((x) => a.artists.add(x));
  }
  return cs.map((c) => c.seeds);
}

export type ThemedMix = { title: string; subtitle: string; items: Track[] };

export function mixName(group: Track[], aff: Affinity): string {
  const score = new Map<string, { n: string; s: number }>();
  for (const t of group) {
    const a = t.artists[0]?.name;
    if (!a) continue;
    const e = score.get(a.toLowerCase()) ?? { n: a, s: 0 };
    e.s += aff.trackScore.get(t.id) ?? 0;
    score.set(a.toLowerCase(), e);
  }
  const top = [...score.values()].sort((a, b) => b.s - a.s).slice(0, 3).map((x) => x.n);
  return top.length ? top.join(', ') + ' and more' : 'Your taste';
}

export function dailyMixes(aff: Affinity, cands: Map<string, Track[]>, day: string, count = 5, size = 40, opts: MixOptions = {}): ThemedMix[] {
  const seeds = aff.topTracks.slice(0, 20);
  if (!seeds.length) return [];
  const weight = (g: Track[]) => g.reduce((n, t) => n + (aff.trackScore.get(t.id) ?? 0), 0);
  const withRadio = seeds.filter((t) => (cands.get(t.id)?.length ?? 0) > 0);
  const without = seeds.filter((t) => !withRadio.includes(t));
  let groups = clusterSeeds(withRadio.length ? withRadio : seeds, cands, count);
  if (withRadio.length) without.forEach((t, i) => groups[i % groups.length].push(t));
  while (groups.length < count) {
    groups.sort((a, b) => b.length - a.length);
    if (groups[0].length < 2) break;
    const [x, y] = clusterSeeds(groups[0], cands, 2);
    groups = [x, y, ...groups.slice(1)];
  }
  groups.sort((a, b) => weight(b) - weight(a));

  const globalRanked = rankCandidates(seeds, cands, aff, opts.adjust);
  const pool = new Set([...globalRanked.map((t) => t.id), ...aff.favorites.map((t) => t.id)]).size;
  const each = Math.max(12, Math.min(size, Math.floor(pool / Math.max(1, groups.length))));
  const taken = new Set<string>();
  const out: ThemedMix[] = [];
  groups.forEach((g, i) => {
    const artists = new Set<string>();
    for (const t of g) for (const a of t.artists) artists.add(a.name.toLowerCase());
    const seen = new Map<string, number>();
    for (const s of g) for (const t of cands.get(s.id) ?? []) for (const a of t.artists) seen.set(a.name.toLowerCase(), (seen.get(a.name.toLowerCase()) ?? 0) + 1);
    for (const [a, n] of seen) if (n >= 2 && aff.knownArtists.has(a)) artists.add(a);
    const familiar = aff.favorites.filter((t) => t.artists.some((a) => artists.has(a.name.toLowerCase())));
    const own = rankCandidates(g, cands, aff, opts.adjust);
    const ownIds = new Set(own.map((t) => t.id));
    const ranked = [...own, ...globalRanked.filter((t) => !ownIds.has(t.id))];
    const items = dailyMix(aff, ranked, day, each, { ...opts, salt: `#${i}`, familiar, known: artists, exclude: taken }).map((t) => ({ ...t, why: explain(t, aff, cands, g) }));
    if (items.length < 8) return;
    items.forEach((t) => taken.add(t.id));
    out.push({ title: '', subtitle: mixName(g, aff), items });
  });
  return out.map((m, i) => ({ ...m, title: `Daily Mix ${i + 1}` }));
}

export const weekKey = (now: number, tz?: number) => {
  if (tz !== undefined) return dayKey(now - ((new Date(now - tz * 60_000).getUTCDay() + 6) % 7) * DAY, tz);
  const d = new Date(now);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return dayKey(d.getTime());
};

// Splits total slots in proportion to weights, handing the leftovers to the largest remainders.
export function apportion(weights: number[], total: number): number[] {
  const sum = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (!sum) return weights.map((_, i) => (i === 0 ? total : 0));
  const exact = weights.map((w) => (Math.max(0, w) / sum) * total);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  for (const i of exact.map((x, i) => i).sort((a, b) => exact[b] - out[b] - (exact[a] - out[a]))) {
    if (left-- <= 0) break;
    out[i]++;
  }
  return out;
}

// Calibrated (Steck, RecSys 2018): the seeds are clustered into taste areas and each area gets a share of the slots
// matching its share of your listening, so the area you play most does not crowd the others out. Within an area,
// songs are drawn by rank with this week's seed, one per artist, new artists only.
export function discoverWeekly(aff: Affinity, cands: Map<string, Track[]>, week: string, size = 30, opts: MixOptions = {}): Track[] {
  const seeds = aff.topTracks.slice(0, 20);
  const withRadio = seeds.filter((s) => (cands.get(s.id)?.length ?? 0) > 0);
  if (!withRadio.length) return [];
  const isNew = (t: Track) => isNewArtist(aff, t) && !aff.skipped.has(t.id);
  const groups = clusterSeeds(withRadio, cands, Math.min(4, withRadio.length));
  const rnd = seeded('dw:' + week);
  const lists = groups.map((g) => pickWeighted(rankCandidates(g, cands, aff, opts.adjust).filter(isNew), Infinity, rnd));
  const quota = apportion(groups.map((g) => g.reduce((n, t) => n + Math.max(0, aff.trackScore.get(t.id) ?? 0), 0)), size);
  const picks: Track[][] = groups.map(() => []);
  const ids = new Set<string>();
  const perArtist = new Map<string, number>();
  const fill = (gi: number, want: number, cap: number) => {
    for (const t of lists[gi]) {
      if (picks[gi].length >= want || ids.size >= size) return;
      if (ids.has(t.id) || (perArtist.get(name(t)) ?? 0) >= cap) continue;
      ids.add(t.id);
      perArtist.set(name(t), (perArtist.get(name(t)) ?? 0) + 1);
      picks[gi].push(t);
    }
  };
  groups.forEach((_, gi) => fill(gi, quota[gi], 1));
  for (const cap of [1, 2]) groups.forEach((_, gi) => fill(gi, size, cap));
  const out: Track[] = [];
  for (let r = 0; out.length < ids.size; r++) for (const p of picks) if (p[r]) out.push(p[r]);
  const picked = spread(out).map((t) => ({ ...t, via: 'discovery' as const, why: explain(t, aff, cands, seeds, true) }));
  return picked.length >= 12 ? picked : [];
}

export function explain(t: Track, aff: Affinity, cands: Map<string, Track[]>, seeds: Track[], fresh = false): string {
  const artist = t.artists[0]?.name;
  if (aff.heavilyPlayed.has(t.id)) return 'One of your most-played songs';
  if ((aff.trackScore.get(t.id) ?? 0) > 0) return 'From your listening';
  const via = seeds.find((s) => (cands.get(s.id) ?? []).some((c) => c.id === t.id));
  if (fresh) return via ? `New artist, like ${via.title}` : 'New artist, close to your taste';
  if (artist && aff.knownArtists.has(artist.toLowerCase())) return `Because you play ${artist}`;
  return via ? `Because you play ${via.title}` : 'Matches your taste';
}

// Shelves keep only songs not by a blocked artist.
export const withoutBlocked = (shelves: Shelf[], aff: { blocked: Set<string> }): Shelf[] =>
  shelves.map((s) => ({ ...s, items: s.items.filter((i) => i.kind !== 'song' || !blockedTrack(aff, i)) }));
