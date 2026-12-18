import { describe, expect, it } from 'vitest';
import { affinity, dailyMix, discoverWeekly, type PlayDoc } from '@/server/recs-core';
import { fits, RELAXED, rerank, spread, SPREAD_MIN, STRICT, type SpreadRule } from '@/server/recs-spread';
import { forgottenFavorites } from '@/server/recs-moments';
import { rankNextUp, sessionOf } from '@/server/recs-context';
import type { Shelf, Track } from '@/lib/types';

const DAY = 86_400_000;
const MIN = 60_000;
const now = Date.UTC(2026, 11, 18, 12);
const T = (id: string, artist: string): Track => ({ kind: 'song', id, title: id, artists: [{ name: artist }] });
const done = (t: Track, ago: number): PlayDoc => ({ track: t, at: now - ago, playedMs: 200_000, completed: true, skipped: false });
const skip = (t: Track, ago: number): PlayDoc => ({ track: t, at: now - ago, playedMs: 5_000, completed: false, skipped: true });
const lead = (t: Track) => t.artists[0].name;

const EITHER_PASS: SpreadRule = { ...RELAXED, gap: 1 };

function assertSpread(list: Track[], rule: SpreadRule = EITHER_PASS) {
  for (let i = 0; i < list.length; i++) for (let g = 1; g <= rule.gap && i + g < list.length; g++) expect(lead(list[i + g])).not.toBe(lead(list[i]));
  for (let i = 0; i < list.length; i++) {
    const counts = new Map<string, number>();
    for (const t of list.slice(i, i + rule.window)) counts.set(lead(t), (counts.get(lead(t)) ?? 0) + 1);
    expect(Math.max(...counts.values())).toBeLessThanOrEqual(rule.perWindow);
  }
}

describe('artist spacing', () => {
  it('keeps any 20 songs in a row to two per artist and never the same artist twice running', () => {
    const list = Array.from({ length: 60 }, (_, i) => T('s' + i, 'A' + (i % 4 === 0 ? 0 : i % 12)));
    const out = spread(list);
    assertSpread(out, STRICT);
    expect(out.length).toBeGreaterThan(20);
    expect(fits([T('x', 'Same')], T('y', 'Same'))).toBe(false);
    expect(fits([T('x', 'Same'), T('o', 'Other')], T('y', 'Same'))).toBe(true);
    expect(fits([T('x', 'Same'), T('o', 'Other')], T('y', 'Same'), RELAXED)).toBe(false);
  });

  it('fills a short mix with a second, looser pass: three per 20, two songs between repeats', () => {
    const list = Array.from({ length: 30 }, (_, i) => T('n' + i, 'B' + (i % 7)));
    const strictOnly = spread(list, 0);
    expect(strictOnly.length).toBe(14);
    assertSpread(strictOnly, STRICT);
    const out = spread(list);
    expect(out.length).toBeGreaterThanOrEqual(SPREAD_MIN);
    expect(out.slice(0, 14).map((t) => t.id)).toEqual(strictOnly.map((t) => t.id));
    assertSpread(out);
    for (let j = 14; j < out.length; j++) for (const g of [1, 2]) expect(lead(out[j - g])).not.toBe(lead(out[j]));
    expect(spread(Array.from({ length: 40 }, (_, i) => T('w' + i, 'W' + (i % 12))))).toEqual(spread(Array.from({ length: 40 }, (_, i) => T('w' + i, 'W' + (i % 12))), 0));
  });

  it('applies to daily mixes and Discover Weekly, and a narrow taste still gets a full daily mix', () => {
    const plays = Array.from({ length: 40 }, (_, i) => done(T('f' + i, 'Fav' + (i % 3)), (i % 5) * DAY + MIN));
    const aff = affinity(plays, [], now);
    const ranked = Array.from({ length: 80 }, (_, i) => T('r' + i, (i % 2 ? 'Fav' : 'New') + (i % 6)));
    assertSpread(dailyMix(aff, ranked, '2026-12-18', 40));
    const cands = new Map(aff.topTracks.map((s, i) => [s.id, Array.from({ length: 30 }, (_, j) => T(`d${i}_${j}`, 'Fresh' + ((i + j) % 9)))]));
    assertSpread(discoverWeekly(aff, cands, '2026-12-14'));
    const narrow = Array.from({ length: 40 }, (_, i) => T('q' + i, 'Q' + (i % 5)));
    const mix = dailyMix(affinity([], [], now), narrow, '2026-12-18', 20);
    expect(mix.length).toBeGreaterThan(5 * STRICT.perWindow);
    assertSpread(mix);
  });
});

describe('offline re-rank', () => {
  const mix = (n: number): Track[] => Array.from({ length: n }, (_, i) => ({ ...T('m' + i, 'Art' + (i % 5)), via: 'deep' as const }));

  it('drops songs skipped, snoozed or blocked since the mix was built and lifts songs liked since', () => {
    const shelves: Shelf[] = [{ title: 'Daily Mix 1', items: mix(20) }];
    const aff = { skipped: new Set(['m1']), blocked: new Set(['art2']) };
    const [out] = rerank(shelves, aff, new Set(['m9']), new Set(['m3']));
    const ids = out.items.map((t) => t.id);
    expect(ids).not.toContain('m1');
    expect(ids).not.toContain('m3');
    expect(ids.some((id) => ['m2', 'm7', 'm12', 'm17'].includes(id))).toBe(false);
    expect(ids.indexOf('m9')).toBeLessThan(ids.indexOf('m8'));
    assertSpread(out.items as Track[]);
  });

  it('keeps On Repeat and non-song shelves in their order and drops shelves left empty', () => {
    const repeat = Array.from({ length: 6 }, (_, i) => ({ ...T('r' + i, 'Same'), via: 'repeat' as const }));
    const albums = [{ kind: 'album', id: 'al1', title: 'x', artists: [] }] as unknown as Shelf['items'];
    const out = rerank(
      [{ title: 'On Repeat', items: repeat }, { title: 'New releases', items: albums }, { title: 'Gone', items: [T('g', 'Gone')] }],
      { skipped: new Set(['g']), blocked: new Set() },
      new Set(),
      new Set(),
    );
    expect(out.map((s) => s.title)).toEqual(['On Repeat', 'New releases']);
    expect(out[0].items.map((t) => t.id)).toEqual(repeat.map((t) => t.id));
  });
});

describe('Forgotten Favorites', () => {
  it('brings back songs finished 3+ times and not played for 30 days, spread out and stable per day', () => {
    const plays: PlayDoc[] = [];
    for (let i = 0; i < 16; i++) for (let k = 0; k < 3; k++) plays.push(done(T('old' + i, 'Old' + (i % 6)), (40 + i) * DAY + k * MIN));
    for (let k = 0; k < 3; k++) plays.push(done(T('recent', 'Now'), 5 * DAY + k * MIN));
    for (let k = 0; k < 3; k++) plays.push(done(T('twice', 'Old0'), 60 * DAY + k * MIN));
    plays.push(skip(T('twice', 'Old0'), 2 * DAY));
    for (let k = 0; k < 2; k++) plays.push(done(T('few', 'Old1'), 50 * DAY + k * MIN));
    const aff = affinity(plays, [], now);
    const a = forgottenFavorites(aff, now, '2026-12-18');
    const ids = a.map((t) => t.id);
    expect(ids.length).toBeGreaterThanOrEqual(10);
    expect(ids).not.toContain('recent');
    expect(ids).not.toContain('twice');
    expect(ids).not.toContain('few');
    expect(a.every((t) => t.via === 'rewind' && t.why?.startsWith('A favourite you last played'))).toBe(true);
    assertSpread(a);
    expect(forgottenFavorites(aff, now, '2026-12-18').map((t) => t.id)).toEqual(ids);
    expect(forgottenFavorites(aff, now, '2026-12-18', 30, new Set(ids)).length).toBe(0);
  });

  it('stays empty when too few songs qualify', () => {
    const aff = affinity([0, 1, 2].map((k) => done(T('one', 'X'), 40 * DAY + k * MIN)), [], now);
    expect(forgottenFavorites(aff, now, '2026-12-18')).toEqual([]);
  });
});

describe('session-aware next up', () => {
  it('pivots toward the artists of the last few plays, newest first', () => {
    const aff = affinity([], [], now);
    const plays = [done(T('p1', 'Mood'), 3 * MIN), done(T('p2', 'Earlier'), 8 * MIN)];
    const s = sessionOf(plays, now);
    expect(s.recent.get('mood')).toBe(1);
    expect(s.recent.get('earlier')).toBeCloseTo(7 / 8);
    const list = [T('seed', 'Seed'), T('a1', 'Other'), T('a2', 'Other2'), T('b', 'Earlier'), T('c', 'Mood')];
    expect(rankNextUp(list, 'seed', new Set(), aff, sessionOf([], now)).map((t) => t.id)).toEqual(['a1', 'a2', 'b', 'c']);
    expect(rankNextUp(list, 'seed', new Set(), aff, s).map((t) => t.id)).toEqual(['b', 'a1', 'c', 'a2']);
  });

  it('counts at most the last eight plays and ignores skips', () => {
    const plays = [skip(T('s', 'Skipped'), MIN), ...Array.from({ length: 10 }, (_, i) => done(T('p' + i, 'A' + i), (i + 2) * 4 * MIN))];
    const s = sessionOf(plays, now);
    expect(s.recent.has('skipped')).toBe(false);
    expect(s.recent.size).toBe(8);
    expect(s.recent.has('a8')).toBe(false);
  });
});
