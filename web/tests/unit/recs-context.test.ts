import { describe, expect, it } from 'vitest';
import { affinity, apportion, dailyMix, discoverWeekly, rankCandidates, type PlayDoc } from '@/server/recs-core';
import { rankNextUp, sessionOf } from '@/server/recs-context';
import type { Track } from '@/lib/types';

const DAY = 86_400_000;
const MIN = 60_000;
const now = Date.UTC(2026, 10, 18, 20);
const T = (id: string, artist = 'A' + id): Track => ({ kind: 'song', id, title: id, artists: [{ name: artist }] });
const P = (t: Track, ago: number, how: 'done' | 'skip'): PlayDoc => ({ track: t, at: now - ago, playedMs: how === 'done' ? 180_000 : 10_000, completed: how === 'done', skipped: how === 'skip' });

describe('listening session', () => {
  const plays = [P(T('a', 'Loud'), 4 * MIN, 'skip'), P(T('b', 'Loud'), 8 * MIN, 'skip'), P(T('c', 'Calm'), 12 * MIN, 'done'), P(T('old', 'Old'), 120 * MIN, 'done')];

  it('reads back from the newest play to the first long gap', () => {
    const s = sessionOf(plays, now);
    expect([...s.played].sort()).toEqual(['a', 'b', 'c']);
    expect(s.skipped.get('loud')).toBe(2);
    expect(s.finished.get('calm')).toBe(1);
    expect(sessionOf(plays, now + 3 * 3600_000).played.size).toBe(0);
  });

  it('drops songs heard in the session, halves artists skipped in it and lifts the artist just finished and artists the listener likes', () => {
    const aff = affinity(Array.from({ length: 6 }, (_, i) => P(T('liked' + i, 'Fav'), (i + 1) * DAY, 'done')), [], now);
    const list = [T('seed', 'Seed'), T('x1', 'Loud'), T('x2', 'Calm'), T('x3', 'Fav'), T('c', 'Calm'), T('x5', 'Other'), T('x6', 'Other2')];
    const next = rankNextUp(list, 'seed', new Set(['x6']), aff, sessionOf(plays, now));
    expect(next.map((t) => t.id)).toEqual(['x2', 'x3', 'x5', 'x1']);
    expect(next.every((t) => t.via === 'radio')).toBe(true);
  });
});

describe('mix balance inside a mix', () => {
  const lib = Array.from({ length: 30 }, (_, i) => T('f' + i, 'Fav' + (i % 10)));
  const known = Array.from({ length: 40 }, (_, i) => T('k' + i, 'Fav' + (i % 10)));
  const fresh = Array.from({ length: 40 }, (_, i) => T('n' + i, 'New' + (i % 25)));
  const aff = affinity(lib.map((t) => P(t, 2 * DAY, 'done')), [], now);
  const count = (m: Track[], via: string) => m.filter((t) => t.via === via).length;
  const near = (got: number, want: number) => expect(Math.abs(got - want)).toBeLessThanOrEqual(1);

  it('tags every song with the part of the mix it fills, in the shares given', () => {
    const def = dailyMix(aff, [...known, ...fresh], '2026-11-21', 40);
    expect(def.length).toBe(40);
    expect(def.every((t) => t.via === 'familiar' || t.via === 'deep' || t.via === 'discovery')).toBe(true);
    near(count(def, 'familiar'), 16);
    near(count(def, 'deep'), 16);
    near(count(def, 'discovery'), 8);
    const tilted = dailyMix(aff, [...known, ...fresh], '2026-11-21', 40, { shares: { familiar: 0.25, deep: 0.4, discovery: 0.35 } });
    near(count(tilted, 'familiar'), 10);
    near(count(tilted, 'deep'), 16);
    near(count(tilted, 'discovery'), 14);
    for (const m of [def, tilted]) for (let i = 1; i < m.length; i++) expect(m[i].artists[0].name).not.toBe(m[i - 1].artists[0].name);
  });

  it('ranks a candidate shown often and never played below the others', () => {
    const s = T('s', 'S');
    const a = affinity([P(s, DAY, 'done')], [], now);
    const cands = new Map([['s', [T('a', 'X'), T('b', 'Y'), T('c', 'Z')]]]);
    expect(rankCandidates([s], cands, a).map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(rankCandidates([s], cands, a, (t) => (t.id === 'a' ? 0.3 : 1)).map((t) => t.id)).toEqual(['b', 'c', 'a']);
  });
});

describe('calibrated Discover Weekly', () => {
  it('splits the slots across taste areas in proportion to how much each is played', () => {
    const rock = Array.from({ length: 3 }, (_, i) => T('rock' + i, 'Rocker' + i));
    const jazz = Array.from({ length: 3 }, (_, i) => T('jazz' + i, 'Jazzer' + i));
    const plays = [...rock.flatMap((t) => [1, 2, 3, 4, 5, 6].map((d) => P(t, d * DAY, 'done'))), ...jazz.flatMap((t) => [1, 2].map((d) => P(t, d * DAY, 'done')))];
    const aff = affinity(plays, [], now);
    const rockNew = Array.from({ length: 40 }, (_, i) => T('rn' + i, 'RockNew' + i));
    const jazzNew = Array.from({ length: 40 }, (_, i) => T('jn' + i, 'JazzNew' + i));
    const cands = new Map<string, Track[]>([...rock.map((t) => [t.id, rockNew] as [string, Track[]]), ...jazz.map((t) => [t.id, jazzNew] as [string, Track[]])]);
    const list = discoverWeekly(aff, cands, '2026-11-16');
    expect(list.length).toBe(30);
    const fromRock = list.filter((t) => t.id.startsWith('rn')).length;
    expect(fromRock).toBeGreaterThanOrEqual(20);
    expect(fromRock).toBeLessThanOrEqual(25);
    expect(list.slice(0, 4).some((t) => t.id.startsWith('jn'))).toBe(true);
    expect(list.every((t) => t.via === 'discovery')).toBe(true);
  });

  it('apportions slots by largest remainder', () => {
    expect(apportion([3, 1], 30)).toEqual([23, 7]);
    expect(apportion([1, 1, 1], 10)).toEqual([4, 3, 3]);
    expect(apportion([0, 0], 5)).toEqual([5, 0]);
    expect(apportion([2, 1, 1], 30).reduce((a, b) => a + b, 0)).toBe(30);
  });
});
