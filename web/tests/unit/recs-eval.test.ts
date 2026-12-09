import { describe, expect, it } from 'vitest';
import { actrScorer, BASELINES, evaluate, sourceReport, summarize, tune, tuneSignals } from '@/server/recs-eval';
import type { PlayDoc } from '@/server/recs-core';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
const song = (id: string, artist = 'A' + id) => ({ kind: 'song' as const, id, title: id, artists: [{ name: artist }] });
const play = (id: string, day: number, completed = true): PlayDoc => ({ track: song(id), at: T0 + day * DAY, playedMs: completed ? 200_000 : 5_000, completed, skipped: !completed });

function history(days: number, favourites: string[], noise = 0): PlayDoc[] {
  const out: PlayDoc[] = [];
  for (let d = 0; d < days; d++) {
    for (const f of favourites) out.push(play(f, d + 0.1));
    for (let n = 0; n < noise; n++) out.push(play(`n${d}-${n}`, d + 0.5));
  }
  return out;
}

describe('recommendation evaluation', () => {
  it('scores a stable listener highly and reports how much of the future is already known', () => {
    const plays = history(120, ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8'], 2);
    const results = evaluate(plays, [], BASELINES, { windows: 4, minTrain: 50, minTest: 3 });
    expect(results.length).toBe(4);
    const s = summarize(results);
    expect(s.scorers.current.recall[0]).toBe(1);
    expect(s.scorers.current.precision[0]).toBeCloseTo(0.8);
    expect(s.reachable).toBeLessThan(1);
    expect(s.scorers.current.ndcg[0]).toBeGreaterThan(0.9);
  });

  it('never lets the test window leak into training', () => {
    const plays = history(80, ['f1', 'f2', 'f3', 'f4', 'f5'], 0);
    let leaked = false;
    evaluate(plays, [], { spy: (train, _likes, now) => ((leaked ||= train.some((p) => p.at > now)), { tracks: [], artists: [] }) }, { windows: 3, minTrain: 20, minTest: 3 });
    expect(leaked).toBe(false);
  });

  it('skips windows that have too little history or too few repeats', () => {
    const plays = [play('x', 0), play('y', 1)];
    expect(evaluate(plays, [], BASELINES, { windows: 3 })).toEqual([]);
  });

  it('tuning compares a held-out half against the default', () => {
    const plays = history(200, ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'], 1);
    const t = tune(plays, [], { windows: 4, minTrain: 50, minTest: 3 });
    expect(t.tuneWindows).toBeGreaterThan(0);
    expect(t.validateWindows).toBeGreaterThan(0);
    expect(t.bestTuneNdcg).toBeGreaterThanOrEqual(t.defaultTuneNdcg);
  });

  it('scores plays without a source the same with and without source weights, and keeps diversity in range', () => {
    const plays = history(120, ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8'], 2);
    const s = summarize(evaluate(plays, [], BASELINES, { windows: 4, minTrain: 50, minTest: 3 }));
    expect(Object.keys(s.scorers)).toEqual(['current', 'flat', 'actr', 'popularity', 'recency']);
    expect(s.scorers.current.ndcg).toEqual(s.scorers.flat.ndcg);
    for (const m of Object.values(s.scorers))
      for (const d of m.diversity) {
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(1);
      }
  });

  it('ACT-R ranks by frequency and recency together and ignores skips', () => {
    const now = T0 + 100 * DAY;
    const plays = [play('often', 10), play('often', 20), play('often', 30), play('recent', 99.9), play('old', 50), play('skipped', 99.95, false)];
    expect(actrScorer()(plays, [], now).tracks).toEqual(['recent', 'often', 'old']);
  });

  it('tunes the source weights on older windows and reports how each source reads', () => {
    const plays = history(200, ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'], 1).map((p, i) => ({ ...p, src: i % 3 ? 'search' : 'radio' }));
    const t = tuneSignals(plays, [], { windows: 4, minTrain: 50, minTest: 3 });
    expect(t.tuneWindows).toBeGreaterThan(0);
    expect(t.validateWindows).toBeGreaterThan(0);
    expect(t.bestTuneNdcg).toBeGreaterThanOrEqual(t.defaultTuneNdcg);
    expect(sourceReport(plays).map((r) => r.group)).toEqual(['organic', 'programmed']);
  });
});
