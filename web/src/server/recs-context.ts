import type { Track } from '@/lib/types';
import { affinity, blockedTrack, dailyMix, diversify, explain, mixName, rankCandidates, type Affinity, type MixOptions, type PlayDoc, type ThemedMix } from './recs-core.ts';

// Context: the part of the day, and the listening session in progress.

export type SlotId = 'morning' | 'afternoon' | 'evening' | 'night';
export type Slot = { id: SlotId; title: string; from: number; to: number };
export const SLOTS: Slot[] = [
  { id: 'morning', title: 'Morning Mix', from: 5, to: 11 },
  { id: 'afternoon', title: 'Afternoon Mix', from: 11, to: 17 },
  { id: 'evening', title: 'Evening Mix', from: 17, to: 22 },
  { id: 'night', title: 'Late Night Mix', from: 22, to: 5 },
];

export const slotOf = (hour: number): Slot => SLOTS.find((s) => (s.from < s.to ? hour >= s.from && hour < s.to : hour >= s.from || hour < s.to)) ?? SLOTS[3];

export const hourOf = (at: number, tzOffsetMin?: number) => (tzOffsetMin === undefined ? new Date(at).getHours() : new Date(at - tzOffsetMin * 60_000).getUTCHours());

const MIN_SLOT_PLAYS = 25;
const SLOT_PHRASE: Record<SlotId, string> = { morning: 'in the morning', afternoon: 'in the afternoon', evening: 'in the evening', night: 'late at night' };

// Each part of the day gets its own affinity, weighted with the account-wide source model so a slot with few plays
// still reads skips and finishes the way this listener means them.
export function slotAffinities(plays: PlayDoc[], now: number, tzOffsetMin?: number, blocked: Set<string> = new Set(), base?: Affinity): { slot: Slot; aff: Affinity }[] {
  const by = new Map<SlotId, PlayDoc[]>();
  for (const p of plays) {
    const id = slotOf(hourOf(p.at, tzOffsetMin)).id;
    const list = by.get(id);
    if (list) list.push(p);
    else by.set(id, [p]);
  }
  return SLOTS.filter((s) => (by.get(s.id) ?? []).filter((p) => !p.skipped).length >= MIN_SLOT_PLAYS).map((slot) => ({
    slot,
    aff: affinity(by.get(slot.id)!, [], now, blocked, undefined, base?.signals),
  }));
}

export function timeMixes(aff: Affinity, slots: { slot: Slot; aff: Affinity }[], cands: Map<string, Track[]>, day: string, size = 30, opts: MixOptions = {}): (ThemedMix & { slot: SlotId })[] {
  const out: (ThemedMix & { slot: SlotId })[] = [];
  for (const { slot, aff: sa } of slots) {
    const seeds = sa.topTracks.slice(0, 4);
    const lift = (t: Track) => {
      const mine = sa.trackScore.get(t.id) ?? 0;
      const all = aff.trackScore.get(t.id) ?? 0;
      return mine * (0.4 + (all > 0 ? Math.min(1, mine / all) : 1));
    };
    const familiar = [...sa.favorites].sort((a, b) => lift(b) - lift(a));
    const ranked = rankCandidates(seeds, cands, sa, opts.adjust);
    const items = dailyMix(sa, ranked, day, size, { ...opts, salt: 't:' + slot.id, familiar, known: sa.knownArtists, exclude: aff.skipped }).map((t) => ({
      ...t,
      why: (sa.trackScore.get(t.id) ?? 0) > 0 ? `You play this ${SLOT_PHRASE[slot.id]}` : explain(t, aff, cands, seeds),
    }));
    if (items.length >= 10) out.push({ title: slot.title, subtitle: mixName(familiar.slice(0, 12), sa), items, slot: slot.id });
  }
  return out;
}

export function orderByNow<T extends { title: string; subtitle?: string }>(mixes: (T & { slot: SlotId })[], hour: number): T[] {
  const now = slotOf(hour).id;
  return [...mixes]
    .sort((a, b) => Number(b.slot === now) - Number(a.slot === now))
    .map(({ slot, ...m }) => ({ ...(m as unknown as T), subtitle: slot === now ? `Right now · ${m.subtitle ?? ''}`.replace(/ · $/, '') : m.subtitle }));
}

// The session in progress: plays back from the newest while the gaps stay under half an hour, at most three hours.
// What the listener skipped or finished in it is a strong hint for the next song, on top of their long-term taste
// (Hansen et al., RecSys 2020, model a listener's taste per session and context for this reason).
export type Session = { played: Set<string>; skipped: Map<string, number>; finished: Map<string, number>; recent: Map<string, number> };

export const RECENT_PLAYS = 8;

export function sessionOf(plays: PlayDoc[], now: number, gapMs = 30 * 60_000, maxMs = 3 * 3600_000): Session {
  const s: Session = { played: new Set(), skipped: new Map(), finished: new Map(), recent: new Map() };
  const recent = [...plays].filter((p) => p.at <= now).sort((a, b) => b.at - a.at);
  let edge = now;
  let heard = 0;
  for (const p of recent) {
    const end = p.at + Math.max(0, p.playedMs);
    if (edge - end > gapMs || now - p.at > maxMs) break;
    edge = p.at;
    s.played.add(p.track.id);
    const weight = !p.skipped && heard < RECENT_PLAYS ? (RECENT_PLAYS - heard++) / RECENT_PLAYS : 0;
    for (const a of p.track.artists) {
      const k = a.name.toLowerCase();
      if (p.skipped) s.skipped.set(k, (s.skipped.get(k) ?? 0) + 1);
      else if (p.completed) s.finished.set(k, (s.finished.get(k) ?? 0) + 1);
      if (weight) s.recent.set(k, (s.recent.get(k) ?? 0) + weight);
    }
  }
  return s;
}

// Radio continuation for the queue. YouTube's order stays the backbone (it tracks the seed song), artists the
// listener likes move up by up to double, artists skipped in this session halve per skip, and songs already heard
// in the session or skipped lately are dropped.
export function rankNextUp(list: Track[], seedId: string, recent: Set<string>, aff: Affinity, session: Session, size = 25): Track[] {
  const keep = list.filter((t) => t.id !== seedId && !recent.has(t.id) && !session.played.has(t.id) && !aff.skipped.has(t.id) && !blockedTrack(aff, t));
  const score = (t: Track, rank: number) => {
    const positional = 1 - (rank / Math.max(1, keep.length)) * 0.5;
    const like = Math.min(1, Math.max(0, ...t.artists.map((a) => aff.artistScore.get(a.name.toLowerCase()) ?? 0)) / 5);
    const skips = Math.max(0, ...t.artists.map((a) => session.skipped.get(a.name.toLowerCase()) ?? 0));
    const mood = Math.min(1, Math.max(0, ...t.artists.map((a) => session.recent.get(a.name.toLowerCase()) ?? 0)));
    return positional * (1 + like) * Math.pow(0.5, skips) * (1 + 0.5 * mood);
  };
  const ranked = keep.map((t, i) => ({ t, s: score(t, i) })).sort((a, b) => b.s - a.s).map((x) => ({ ...x.t, via: 'radio' as const }));
  return diversify(ranked, 3).slice(0, size);
}
