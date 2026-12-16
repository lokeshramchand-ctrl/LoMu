import 'server-only';
import type { Shelf, Track } from '@/lib/types';
import { all } from './sync';
import { explore, radio } from './catalog';
import { cached, isWarm, readStale, writeStale } from './yt';
import { createPool, type Session as Fetcher } from './radio-pool';
import { affinity, dailyMixes, dayKey, discoverWeekly as pickWeekly, diversify, isNewArtist, rankCandidates, weekKey, withoutBlocked, type Affinity, type LikeDoc, type MixOptions, type PlayDoc } from './recs-core';
import { hourOf, orderByNow, rankNextUp, sessionOf, slotAffinities, timeMixes, type SlotId } from './recs-context';
import { coldShelves, COLD_PLAYS, moodMixes, moodPlan, repeatRewind } from './recs-moments';
import { armStats, mixShares } from './recs-bandit';
import { dayNumber, EXPOSURE, exposureDiscount, noteShown, type Exposure } from './recs-exposure';
import { profileOf, type RecsProfile } from './recs-profile';

const SEEDS = 5;
const PER_SEED = 30;
// Bumped when the model changes, so mixes cached for today by the previous model are rebuilt.
const V = 'v6';

const pool = createPool({ fetch: radio, warm: (id) => isWarm(`radio:${id}`), concurrency: 4, budget: 16, dripMs: 2000 });

const candidatesFor = (s: Fetcher, seeds: Track[]) => s.load(seeds, PER_SEED);

const loadPlays = (uid: number) => all(uid, 'play', 40000).map((r) => r.value as PlayDoc);
const loadLikes = (uid: number) => all(uid, 'like', 10000).map((r) => r.value as LikeDoc);
const expKey = (uid: number) => `recs:u${uid}:exposure`;

// Everything that makes one account's mixes its own: its affinity (with its own per-source weights), the mix balance
// its bandit drew for today, and the discount for songs it keeps being shown and ignoring.
type Ctx = { uid: number; aff: Affinity; now: number; tz?: number; opts: MixOptions; shown: Set<string> };

const breathe = () => new Promise<void>((r) => setImmediate(r));

function context(uid: number, plays: PlayDoc[], likes: LikeDoc[], now: number, tz?: number): Ctx {
  const aff = affinity(plays, likes, now, blockedSet(uid));
  const today = dayNumber(now, tz);
  const exposure = readStale<Exposure>(expKey(uid)) ?? {};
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
  const before = readStale<Exposure>(expKey(c.uid)) ?? {};
  const after = noteShown(before, c.shown, dayNumber(c.now, c.tz), (id) => c.aff.lastPlayed.get(id), undefined, c.tz);
  if (after !== before) writeStale(expKey(c.uid), after);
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

export function blockedSet(uid: number): Set<string> {
  return new Set(all(uid, 'block', 5000).map((r) => r.key));
}

const blockSig = (b: Set<string>) => {
  let h = 5381;
  for (const c of [...b].sort().join('|')) h = ((h << 5) + h + c.charCodeAt(0)) | 0;
  return b.size ? (h >>> 0).toString(36) : '0';
};

async function momentsAndRewind(s: Fetcher, c: Ctx): Promise<Shelf[]> {
  const day = dayKey(c.now, c.tz);
  const out: Shelf[] = [];
  const rewind = repeatRewind(c.aff, weekKey(c.now, c.tz));
  if (rewind.length) out.push({ title: 'Repeat Rewind', subtitle: 'Songs you loved, a while ago', items: rewind });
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

const memo = new Map<number, { at: number; aff: Affinity }>();

export async function userAffinity(uid: number): Promise<Affinity> {
  const hit = memo.get(uid);
  if (hit && Date.now() - hit.at < 60_000) return hit.aff;
  const plays = loadPlays(uid);
  await breathe();
  const aff = affinity(plays, loadLikes(uid), Date.now(), blockedSet(uid));
  memo.set(uid, { at: Date.now(), aff });
  return aff;
}

export function buildMixes(uid: number, tz?: number): Promise<Shelf[]> {
  return cached(`recs:u${uid}:mixes:${tz ?? 'srv'}`, 3 * 60_000, async () => {
    const plays = loadPlays(uid);
    const likes = loadLikes(uid);
    await breathe();
    const c = context(uid, plays, likes, Date.now(), tz);
    const { aff } = c;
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
    return withoutBlocked(shelves, aff);
  });
}

export async function nextUp(uid: number, seedId: string, recent: string[] = []): Promise<Track[]> {
  const aff = { ...(await userAffinity(uid)), blocked: blockedSet(uid) };
  const session = sessionOf(all(uid, 'play', 60).map((r) => r.value as PlayDoc), Date.now());
  return rankNextUp(await radio(seedId), seedId, new Set(recent), aff, session);
}

export function recsProfile(uid: number): RecsProfile {
  const plays = loadPlays(uid);
  const likes = loadLikes(uid);
  const now = Date.now();
  const c = context(uid, plays, likes, now);
  return profileOf(plays, likes, c.aff, armStats(plays, now), c.opts.shares!, readStale<Exposure>(expKey(uid)) ?? {}, dayNumber(now));
}
