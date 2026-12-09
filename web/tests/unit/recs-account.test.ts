import { describe, expect, it } from 'vitest';
import { affinity, DEFAULT_SHARES, seeded, type PlayDoc } from '@/server/recs-core';
import { describeSignals, FLAT, originOf, signalModel, type SignalModel } from '@/server/recs-signals';
import { ARMS, BANDIT, armStats, betaSample, bounded, mixShares } from '@/server/recs-bandit';
import { dayNumber, exposureDiscount, exposureSummary, noteShown, type Exposure } from '@/server/recs-exposure';
import { profileOf } from '@/server/recs-profile';
import type { RecVia, Track } from '@/lib/types';

const DAY = 86_400_000;
const now = Date.UTC(2026, 10, 18, 12);
const T = (id: string, artist = 'A' + id): Track => ({ kind: 'song', id, title: id, artists: [{ name: artist }] });
const P = (t: Track, daysAgo: number, how: 'done' | 'skip', extra: Partial<PlayDoc> = {}): PlayDoc => ({
  track: t,
  at: now - daysAgo * DAY,
  playedMs: how === 'done' ? 180_000 : 8_000,
  completed: how === 'done',
  skipped: how === 'skip',
  ...extra,
});
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('per-account signal weights', () => {
  it('scores plays recorded before sources existed exactly as before', () => {
    const plays = [P(T('a'), 1, 'done'), P(T('b'), 2, 'skip'), P(T('a'), 10, 'done'), P(T('c'), 3, 'done'), P(T('c'), 4, 'skip')];
    const sourced = affinity(plays, [], now);
    const flat = affinity(plays, [], now, new Set(), undefined, signalModel(plays, now, FLAT));
    expect([...sourced.trackScore]).toEqual([...flat.trackScore]);
    expect(sourced.skipped).toEqual(flat.skipped);
    expect(sourced.skipped.has('b')).toBe(true);
  });

  it('drops a skipped recommendation but not a song skipped once in the listener’s own album', () => {
    const history = Array.from({ length: 40 }, (_, i) => P(T('h' + i), 5 + i * 0.1, 'done', { src: 'library' }));
    const aff = affinity([...history, P(T('mine'), 1, 'skip', { src: 'album' }), P(T('rec'), 1, 'skip', { src: 'mix' })], [], now);
    expect(aff.skipped.has('rec')).toBe(true);
    expect(aff.skipped.has('mine')).toBe(false);
    const twice = affinity([...history, P(T('mine'), 1, 'skip', { src: 'album' }), P(T('mine'), 2, 'skip', { src: 'album' })], [], now);
    expect(twice.skipped.has('mine')).toBe(true);
  });

  const account = (radioOutcome: (i: number) => 'done' | 'skip') => {
    const plays: PlayDoc[] = [];
    for (let i = 0; i < 100; i++) plays.push(P(T('o' + i), 1 + i * 0.2, 'done', { src: 'search' }));
    for (let i = 0; i < 100; i++) plays.push(P(T('r' + i), 1 + i * 0.2, radioOutcome(i), { src: 'radio' }));
    return signalModel(plays, now);
  };
  const radio = (m: SignalModel, how: 'done' | 'skip') => m.weight(P(T('x'), 0, how, { src: 'radio' }));

  it('learns less from a radio skip when this listener skips half the radio', () => {
    const skippy = account((i) => (i < 50 ? 'skip' : 'done'));
    const patient = account((i) => (i < 5 ? 'skip' : 'done'));
    expect(radio(skippy, 'skip').skip).toBeLessThan(radio(patient, 'skip').skip);
    expect(radio(skippy, 'skip').skip).toBeLessThan(0.75);
    expect(radio(patient, 'skip').skip).toBeGreaterThanOrEqual(0.75);
  });

  it('learns less from a radio finish when this listener leaves the radio running, and never more than from a chosen song', () => {
    const picky = account((i) => (i < 40 ? 'done' : 'skip'));
    const leanBack = account((i) => (i < 97 ? 'done' : 'skip'));
    expect(radio(picky, 'done').finish).toBeGreaterThan(radio(leanBack, 'done').finish);
    for (const m of [picky, leanBack]) expect(radio(m, 'done').finish).toBeLessThanOrEqual(m.weight(P(T('y'), 0, 'done', { src: 'search' })).finish);
  });

  it('counts imported plays a little less than plays a LoMu player measured', () => {
    const m = signalModel([], now);
    const base = P(T('a'), 1, 'done');
    expect(m.weight(base).finish).toBe(1);
    expect(m.weight({ ...base, origin: 'spotify' }).finish).toBeCloseTo(0.85);
    expect(originOf({ ...base, track: { ...base.track, thumb: 'https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg' } })).toBe('import');
    expect(originOf(base)).toBe('lomu');
    expect(originOf({ ...base, origin: 'bogus' })).toBe('lomu');
  });

  it('leaves the calibration alone when plays without a source are added, and reports only groups with plays', () => {
    const sourced = [...Array.from({ length: 30 }, (_, i) => P(T('s' + i), 2, 'done', { src: 'search' })), ...Array.from({ length: 10 }, (_, i) => P(T('r' + i), 3, i % 2 ? 'skip' : 'done', { src: 'radio' }))];
    const legacy = Array.from({ length: 50 }, (_, i) => P(T('l' + i), 2, 'skip'));
    const a = signalModel(sourced, now);
    const b = signalModel([...sourced, ...legacy], now);
    expect(b.factor).toEqual(a.factor);
    expect(describeSignals(a).map((r) => r.group)).toEqual(['organic', 'programmed']);
    expect(describeSignals(b).map((r) => r.group)).toEqual(['organic', 'programmed', 'unknown']);
    const organic = describeSignals(a)[0];
    expect(organic.finishWeight).toBe(1);
    expect(organic.skipWeight).toBeLessThanOrEqual(0.7);
  });
});

const mixPlay = (via: RecVia, i: number, skipped: boolean): PlayDoc => ({
  track: { ...T(via + i), via },
  at: now - ((i % 20) * DAY) / 4,
  playedMs: skipped ? 5_000 : 200_000,
  completed: !skipped,
  skipped,
  src: 'mix',
});

describe('mix balance per account', () => {
  it('only learns from tagged songs played out of a mix', () => {
    const s = armStats([mixPlay('familiar', 1, false), { ...mixPlay('deep', 2, true), src: 'search' }, { ...mixPlay('discovery', 3, false), track: T('plain') }, mixPlay('rewind', 4, false)], now);
    expect(s.familiar.tries).toBeCloseTo(1, 1);
    expect(s.familiar.wins).toBeCloseTo(1, 1);
    expect(s.deep.tries).toBe(0);
    expect(s.discovery.tries).toBe(0);
  });

  it('with no history keeps the default split on average, the same all day and different across days', () => {
    const empty = armStats([], now);
    const a = mixShares(empty, '7:2026-11-18');
    expect(mixShares(empty, '7:2026-11-18')).toEqual(a);
    expect(a.familiar + a.deep + a.discovery).toBeCloseTo(1);
    const days = Array.from({ length: 300 }, (_, i) => mixShares(empty, `7:day${i}`));
    expect(new Set(days.map((d) => d.discovery.toFixed(4))).size).toBeGreaterThan(100);
    expect(mean(days.map((d) => d.familiar))).toBeCloseTo(DEFAULT_SHARES.familiar, 1);
    expect(mean(days.map((d) => d.discovery))).toBeCloseTo(DEFAULT_SHARES.discovery, 1);
  });

  it('leans toward the kinds of recommendation this account plays and away from the ones it skips, within bounds', () => {
    const plays = [
      ...Array.from({ length: 200 }, (_, i) => mixPlay('familiar', i, i % 5 !== 0)),
      ...Array.from({ length: 200 }, (_, i) => mixPlay('deep', i, i % 2 === 0)),
      ...Array.from({ length: 200 }, (_, i) => mixPlay('discovery', i, i % 20 === 0)),
    ];
    const stats = armStats(plays, now);
    for (let d = 0; d < 7; d++) {
      const s = mixShares(stats, `9:2026-11-${10 + d}`);
      expect(s.discovery).toBeGreaterThan(0.25);
      expect(s.familiar).toBeLessThan(0.3);
      expect(s.familiar + s.deep + s.discovery).toBeCloseTo(1);
      for (const arm of ARMS) {
        expect(s[arm]).toBeGreaterThanOrEqual(BANDIT.bounds[arm][0] - 1e-9);
        expect(s[arm]).toBeLessThanOrEqual(BANDIT.bounds[arm][1] + 1e-9);
      }
    }
  });

  it('draws Beta samples with the right mean, for shapes above and below one', () => {
    const rnd = seeded('beta');
    const xs = Array.from({ length: 4000 }, () => betaSample(2, 6, rnd));
    expect(mean(xs)).toBeCloseTo(0.25, 1);
    expect(Math.min(...xs)).toBeGreaterThan(0);
    expect(Math.max(...xs)).toBeLessThan(1);
    expect(mean(Array.from({ length: 4000 }, () => betaSample(0.5, 0.5, rnd)))).toBeCloseTo(0.5, 1);
  });

  it('scales shares to sum to one inside their bounds', () => {
    const out = bounded([1, 1, 1], [[0, 1], [0, 1], [0, 0.2]]);
    expect(out[0]).toBeCloseTo(0.4);
    expect(out[1]).toBeCloseTo(0.4);
    expect(out[2]).toBeCloseTo(0.2);
  });
});

describe('impression discounting', () => {
  const d0 = dayNumber(now);
  const never = () => undefined;

  it('fades a song shown day after day and never played, and forgets it after three weeks', () => {
    let mem: Exposure = {};
    expect(exposureDiscount(mem, 'x', d0)).toBe(1);
    for (let d = 0; d < 3; d++) mem = noteShown(mem, ['x'], d0 + d, never);
    expect(mem.x).toEqual([3, d0, d0 + 2]);
    expect(exposureDiscount(mem, 'x', d0 + 3)).toBeCloseTo(0.5);
    expect(exposureSummary(mem, d0 + 3)).toEqual({ tracked: 1, fading: 1 });
    expect(exposureDiscount(mem, 'x', d0 + 2 + 22)).toBe(1);
    expect(noteShown(mem, [], d0 + 2 + 22, never)).toEqual({});
  });

  it('clears the count once the song is played, from anywhere', () => {
    let mem = noteShown({}, ['x'], d0, never);
    mem = noteShown(mem, ['x'], d0 + 1, never);
    const playedAt = now + DAY;
    expect(exposureDiscount(mem, 'x', d0 + 2, playedAt)).toBe(1);
    expect(exposureDiscount(mem, 'x', d0 + 2, now - DAY)).toBeLessThan(1);
    mem = noteShown(mem, ['x'], d0 + 2, () => playedAt);
    expect(mem.x).toEqual([1, d0 + 2, d0 + 2]);
  });

  it('only writes when something changed', () => {
    const mem = noteShown({}, ['x', 'y'], d0, never);
    expect(noteShown(mem, ['x', 'y'], d0, never)).toBe(mem);
    expect(noteShown(mem, ['x'], d0 + 1, never)).not.toBe(mem);
  });
});

describe('account profile', () => {
  it('reports where plays came from, how recommendations landed and the mix balance', () => {
    const disc = { ...T('d1', 'Newbie'), via: 'discovery' as const };
    const plays: PlayDoc[] = [
      P(disc, 10, 'done', { src: 'mix', dev: 'web' }),
      P(disc, 2, 'done', { src: 'library', dev: 'android' }),
      P({ ...T('d2', 'Other'), via: 'discovery' }, 5, 'skip', { src: 'mix', dev: 'web' }),
      P(T('r1'), 3, 'skip', { src: 'radio', dev: 'desktop' }),
      P(T('s1'), 1, 'done', { origin: 'spotify' }),
    ];
    const aff = affinity(plays, [], now);
    const p = profileOf(plays, [], aff, armStats(plays, now), DEFAULT_SHARES, {}, dayNumber(now));
    expect(p.plays.total).toBe(5);
    expect(p.plays.withSource).toBe(4);
    expect(p.plays.byOrigin).toEqual({ lomu: 4, spotify: 1 });
    expect(p.plays.bySource).toEqual({ mix: 2, library: 1, radio: 1, unknown: 1 });
    expect(p.plays.byDevice).toEqual({ web: 2, android: 1, desktop: 1, unknown: 1 });
    expect(p.outcomes).toEqual({ fromMixes: 2, mixAcceptance: 0.5, radioAcceptance: 0, discoveriesTried: 2, discoveriesKept: 1 });
    expect(p.mix.shares).toEqual({ familiar: 0.4, deep: 0.4, discovery: 0.2 });
    expect(p.mix.arms.find((a) => a.arm === 'discovery')!.plays).toBeGreaterThan(1.5);
    expect(p.taste.topArtists[0].name).toBe('newbie');
  });
});
