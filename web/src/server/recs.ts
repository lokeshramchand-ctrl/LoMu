import 'server-only';
import type { Shelf, Track } from '@/lib/types';
import { one, push } from './sync';
import { explore, radio } from './catalog';
import { cached, isWarm, readStale, writeStale } from './yt';
import { createPool, type Session as Fetcher } from './radio-pool';
import { affinity, dailyMixes, dayKey, discoverWeekly as pickWeekly, diversify, isNewArtist, rankCandidates, weekKey, withoutBlocked, type Affinity, type MixOptions, type PlayDoc } from './recs-core';
import { rerank, spread } from './recs-spread';
import { hourOf, orderByNow, rankNextUp, sessionOf, slotAffinities, timeMixes, type SlotId } from './recs-context';
import { coldShelves, COLD_PLAYS, forgottenFavorites, moodMixes, moodPlan, repeatRewind } from './recs-moments';
import { armStats, mixShares } from './recs-bandit';
import { dayNumber, EXPOSURE, exposureDiscount, noteShown, type Exposure } from './recs-exposure';
import { profileOf, type RecsProfile } from './recs-profile';
import { likesOf, playsOf, recsState, snoozedNow } from './recs-state';

const SEEDS = 5;
const PER_SEED = 30;
// Bumped when the model changes, so mixes cached for today by the previous model are rebuilt.
const V = 'v7';
const BUILD_MS = 120_000;
const AFF_TTL = 10 * 60_000;

const pool = createPool({ fetch: radio, warm: (id) => isWarm(`radio:${id}`), concurrency: 4, budget: 16, dripMs: 2000 });

const candidatesFor = (s: Fetcher, seeds: Track[]) => s.load(seeds, PER_SEED);

const expKey = (uid: number) => `recs:u${uid}:exposure`;

function readExposure(uid: number): Exposure {
  const v = one(uid, 'rec_profile', 'exposure') ?? readStale<Exposure>(expKey(uid));
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Exposure) : {};
}

const writeExposure = (uid: number, e: Exposure) => push(uid, [{ kind: 'rec_profile', key: 'exposure', value: e, updated: Date.now() }]);

// Everything that makes one account's mixes its own: its affinity (with its own per-source weights), the mix balance
// its bandit drew for today, and the discount for songs it keeps being shown and ignoring.
type Ctx = { uid: number; aff: Affinity; now: number; tz?: number; opts: MixOptions; shown: Set<string> };

const breathe = () => new Promise<void>((r) => setImmediate(r));

function context(uid: number, plays: PlayDoc[], aff: Affinity, now: number, tz?: number): Ctx {
  const today = dayNumber(now, tz);
  const exposure = readExposure(uid);
  const opts: MixOptions = {
    shares: mixShares(armStats(plays, now), `${uid}:${dayKey(now, tz)}`),
    adjust: (t) => exposureDiscount(exposure, t.id, today, aff.lastPlayed.get(t.id), undefined, tz),
  };
  return { uid, aff, now, tz, opts, shown: new Set() };
}

const show = (c: Ctx, shelves: { items: { id: string }[] }[]) => {
  for (const s of shelves) for (const t of s.items.slice(0, EXPOSURE.visible)) c.shown.add(t.id);
};

function remember(c: Ctx) {
  if (!c.shown.size) return;
  const before = readExposure(c.uid);
  const after = noteShown(before, c.shown, dayNumber(c.now, c.tz), (id) => c.aff.lastPlayed.get(id), undefined, c.tz);
  if (after !== before) writeExposure(c.uid, after);
}

const sig = (aff: Affinity) => `${Math.floor(aff.playCount / 1000)}:${blockSig(aff.blocked)}`;

async function dailyPlaylists(s: Fetcher, c: Ctx): Promise<Shelf[]> {
  const day = dayKey(c.now, c.tz);
  const key = `recs:u${c.uid}:mixes:${V}:${day}:${sig(c.aff)}`;
  const kept = readStale<Shelf[]>(key);
  if (kept && kept.length >= 5) return kept;
  const seeds = c.aff.topTracks.slice(0, 20);
  const { map, ok, skipped } = await candidatesFor(s, seeds);
  if (!ok && seeds.length) return readStale<Shelf[]>(`recs:u${c.uid}:mixes:${V}:last`) ?? [];
  const shelves: Shelf[] = dailyMixes(c.aff, map, day, 5, 40, c.opts).map((m) => ({ title: m.title, subtitle: m.subtitle, items: m.items }));
  if (shelves.length) {
    if (shelves.length >= 5 && !skipped) {
      show(c, shelves);
      writeStale(key, shelves);
    }
    writeStale(`recs:u${c.uid}:mixes:${V}:last`, shelves);
  }
  return shelves;
}

async function timeOfDay(s: Fetcher, c: Ctx, plays: PlayDoc[], tz?: number): Promise<Shelf[]> {
  const day = dayKey(c.now, c.tz);
  const key = `recs:u${c.uid}:tod:${V}:${day}:${tz ?? 'srv'}:${sig(c.aff)}`;
  let built = readStale<(Shelf & { slot: SlotId })[]>(key);
  if (!built) {
    const slots = slotAffinities(plays, c.now, tz, c.aff.blocked, c.aff);
    const seeds = [...new Map(slots.flatMap((x) => x.aff.topTracks.slice(0, 4)).map((t) => [t.id, t])).values()];
    const { map, ok, skipped } = await candidatesFor(s, seeds);
    if (!ok && seeds.length) return [];
    built = timeMixes(c.aff, slots, map, day, 30, c.opts).map((m) => ({ title: m.title, subtitle: m.subtitle, items: m.items, slot: m.slot }));
    if (built.length && !skipped) {
      show(c, built);
      writeStale(key, built);
    }
  }
  return orderByNow<Shelf>(built, tz === undefined ? new Date(c.now).getHours() : hourOf(c.now, tz));
}

async function discoverWeekly(s: Fetcher, c: Ctx): Promise<Shelf | null> {
  const week = weekKey(c.now, c.tz);
  const key = `recs:u${c.uid}:dw:${V}:${week}:${sig(c.aff)}`;
  const kept = readStale<Shelf>(key);
  if (kept) return kept;
  const { map, ok, skipped } = await candidatesFor(s, c.aff.topTracks.slice(0, 20));
  if (!ok) return null;
  const items = pickWeekly(c.aff, map, week, 30, c.opts);
  if (!items.length) return null;
  const shelf: Shelf = { title: 'Discover Weekly', subtitle: 'Artists new to you · changes every Monday', items };
  if (!skipped) {
    show(c, [shelf]);
    writeStale(key, shelf);
  }
  return shelf;
}

async function starterShelves(aff: Affinity): Promise<Shelf[]> {
  if (aff.completedPlays >= COLD_PLAYS) return [];
  try {
    return coldShelves(await explore(), aff);
  } catch {
    return [];
  }
}

const blockSig = (b: Set<string>) => {
  let h = 5381;
  for (const c of [...b].sort().join('|')) h = ((h << 5) + h + c.charCodeAt(0)) | 0;
  return b.size ? (h >>> 0).toString(36) : '0';
};

async function momentsAndRewind(s: Fetcher, c: Ctx): Promise<Shelf[]> {
  const day = dayKey(c.now, c.tz);
  const out: Shelf[] = [];
  const rewind = spread(repeatRewind(c.aff, weekKey(c.now, c.tz)));
  if (rewind.length) out.push({ title: 'Repeat Rewind', subtitle: 'Songs you loved, a while ago', items: rewind });
  const forgotten = forgottenFavorites(c.aff, c.now, day, 30, new Set(rewind.map((t) => t.id)));
  if (forgotten.length) out.push({ title: 'Forgotten Favorites', subtitle: 'Songs you loved and have not played in a month', items: forgotten });
  const plan = moodPlan(c.aff);
  if (plan.length) {
    const key = `recs:u${c.uid}:moods:${V}:${day}:${sig(c.aff)}`;
    let moods = readStale<Shelf[]>(key);
    if (!moods) {
      const { map, ok, skipped } = await candidatesFor(s, [...new Map(plan.flatMap((m) => m.seeds).map((t) => [t.id, t])).values()]);
      if (ok) {
        moods = moodMixes(c.aff, plan, map, day, 30, c.opts).map((m) => ({ title: m.title, subtitle: m.subtitle, items: m.items }));
        if (moods.length && !skipped) {
          show(c, moods);
          writeStale(key, moods);
        }
      }
    }
    out.push(...(moods ?? []));
  }
  return out;
}

const memo = new Map<number, { at: number; version: number; aff: Affinity }>();

export async function userAffinity(uid: number): Promise<Affinity> {
  const s = await recsState(uid);
  const hit = memo.get(uid);
  if (hit && hit.version === s.version && Date.now() - hit.at < AFF_TTL) return hit.aff;
  const version = s.version;
  const plays = playsOf(s);
  await breathe();
  const aff = affinity(plays, likesOf(s), Date.now(), new Set(s.blocked));
  memo.set(uid, { at: Date.now(), version, aff });
  return aff;
}

export async function homeShelves(uid: number, shelves: Shelf[], now = Date.now()): Promise<Shelf[]> {
  const s = await recsState(uid);
  const aff = await userAffinity(uid);
  const liked = new Set(likesOf(s).filter((l) => now - l.at < 86_400_000).map((l) => l.track.id));
  return rerank(shelves, aff, liked, snoozedNow(s, now));
}

export async function warmRadioPool(uid: number): Promise<number> {
  const aff = await userAffinity(uid);
  const { map } = await candidatesFor(pool.session(), aff.topTracks.slice(0, 20));
  return new Set([...map.values()].flat().map((t) => t.id)).size;
}

async function nameSongs(shelves: Shelf[]): Promise<Shelf[]> {
  const nameless = (t: Shelf['items'][number]) => t.kind === 'song' && t.title === 'Unknown' && !t.artists.length;
  const ids = [...new Set(shelves.flatMap((s) => s.items.filter(nameless).map((t) => t.id)))].slice(0, 10);
  if (!ids.length) return shelves;
  const found = new Map((await Promise.all(ids.map((id) => radio(id).catch(() => [])))).map((list, i) => [ids[i], list.find((t) => t.id === ids[i])]));
  return shelves.map((s) => ({ ...s, items: s.items.map((t) => (nameless(t) ? ({ ...t, ...found.get(t.id) } as Track) : t)) }));
}

export function buildMixes(uid: number, tz?: number): Promise<Shelf[]> {
  return cached(`recs:u${uid}:mixes:${tz ?? 'srv'}`, 3 * 60_000, async () => {
    const aff = await userAffinity(uid);
    const s = await recsState(uid);
    const plays = playsOf(s);
    const likes = likesOf(s);
    const c = context(uid, plays, aff, Date.now(), tz);
    await breathe();
    const starter = await starterShelves(aff);
    if (!plays.length && !likes.length) return starter;

    const session = pool.session();
    const seeds = aff.topTracks.slice(0, SEEDS);
    const { map: cands, ok } = await candidatesFor(session, seeds);
    if (!ok && seeds.length && readStale(`recs:u${uid}:mixes:${tz ?? 'srv'}`)) throw new Error('YouTube unreachable');
    const ranked = rankCandidates(seeds, cands, aff, c.opts.adjust);

    const shelves: Shelf[] = [];
    shelves.push(...(await dailyPlaylists(session, c)));
    const dw = await discoverWeekly(session, c);
    if (dw) shelves.push(dw);
    await breathe();
    shelves.push(...(await timeOfDay(session, c, plays, tz)));
    shelves.push(...(await momentsAndRewind(session, c)));

    if (aff.onRepeat.length) shelves.push({ title: 'On Repeat', subtitle: 'Your last 30 days', items: aff.onRepeat.slice(0, 50).map((t) => ({ ...t, via: 'repeat' as const })) });

    for (const seed of seeds.slice(0, 3)) {
      const list = diversify(
        (cands.get(seed.id) ?? []).filter((t) => !aff.heavilyPlayed.has(t.id) && !aff.skipped.has(t.id)),
        2,
      ).slice(0, 15);
      if (list.length >= 5) shelves.push({ title: `Because you played ${seed.title}`, items: list.map((t) => ({ ...t, via: 'radio' as const })) });
    }

    const fresh = ranked.filter((t) => isNewArtist(aff, t));
    const discover = diversify(fresh, 1).slice(0, 20).map((t) => ({ ...t, via: 'discovery' as const }));
    if (discover.length >= 5) {
      const shelf = { title: 'Discover', subtitle: 'Artists you have not played yet', items: discover };
      show(c, [shelf]);
      shelves.push(shelf);
    }
    shelves.push(...starter);
    remember(c);
    return withoutBlocked(await nameSongs(shelves), aff);
  }, BUILD_MS);
}

export async function nextUp(uid: number, seedId: string, recent: string[] = []): Promise<Track[]> {
  const aff = await userAffinity(uid);
  const s = await recsState(uid);
  const snoozed = snoozedNow(s);
  const session = sessionOf(playsOf(s).slice(0, 60), Date.now());
  return rankNextUp((await radio(seedId)).filter((t) => !snoozed.has(t.id)), seedId, new Set(recent), aff, session);
}

export async function recsProfile(uid: number): Promise<RecsProfile> {
  const aff = await userAffinity(uid);
  const s = await recsState(uid);
  const plays = playsOf(s);
  const now = Date.now();
  const c = context(uid, plays, aff, now);
  return profileOf(plays, likesOf(s), c.aff, armStats(plays, now), c.opts.shares!, readExposure(uid), dayNumber(now));
}
