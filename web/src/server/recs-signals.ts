// How much each play tells us, given where it came from, for one account.
//
// Two layers, both multiplied into the play's weight in affinity():
// 1. A prior by source group. Choosing a song (search, library, album, artist) is stronger evidence than letting a
//    recommender's pick finish, and a skip inside the listener's own album is weaker evidence than a skip of a
//    recommendation. Damping programmed plays also slows the loop where a recommender keeps learning from its own
//    picks (Chaney, Stewart and Engelhardt, RecSys 2018; Anderson et al., WWW 2020 on organic vs programmed listening).
// 2. A per-account calibration. An outcome that is common for this listener in this context carries less information
//    than a rare one, so each source's weight is scaled by the self-information of the outcome there relative to the
//    account as a whole (-ln p_source / -ln p_account), clamped. Someone who skips half of all radio songs gets less
//    out of a radio skip than someone who almost never skips, and someone who leaves the radio running and finishes
//    nearly everything gets less out of a radio finish than someone who skips what they do not like.
//    Finishes of songs the listener chose are not calibrated: they finish almost all of them, and the choice already
//    says they want the song. A finish of a song someone else picked never counts more than one the listener picked.
// The clamp keeps one skip inside the listener's own album at most 0.5 x 1.4 = 0.7, under the 0.75 that drops a song
// from recommendations: one such skip never does, two do.
// Plays recorded before sources existed fall in the unknown group, which keeps weight 1, so old histories score as before.

import { GROUPS, cleanOrigin, cleanSource, groupOf, type PlayOrigin, type PlaySource, type SourceGroup } from '../lib/playsource.ts';
import type { PlayDoc } from './recs-core.ts';

const DAY = 86_400_000;

export type SignalTuning = {
  finish: Record<SourceGroup, number>;
  skip: Record<SourceGroup, number>;
  // Completion and skips of imported plays were inferred from timestamps or play time, not measured by a player.
  imported: number;
  // 0 ignores the account's own habits, 1 applies the full self-information ratio.
  calibrate: number;
  range: [number, number];
  // Pseudo-plays that pull a source's rates toward the account's overall rates while it has little data.
  prior: number;
  halfLifeDays: number;
};

export const SIGNALS: SignalTuning = {
  finish: { organic: 1, editorial: 0.85, programmed: 0.7, unknown: 1 },
  skip: { organic: 0.5, editorial: 0.85, programmed: 1, unknown: 1 },
  imported: 0.85,
  calibrate: 1,
  range: [0.5, 1.4],
  prior: 20,
  halfLifeDays: 120,
};

const ones = (): Record<SourceGroup, number> => ({ organic: 1, editorial: 1, programmed: 1, unknown: 1 });

// Every play counts the same, as before sources were recorded. The offline evaluation compares against it.
export const FLAT: SignalTuning = { ...SIGNALS, finish: ones(), skip: ones(), imported: 1, calibrate: 0 };

// The importers build this low-resolution thumbnail; players store YouTube Music's own artwork. It is the only trace
// of where a play came from for plays imported before origins were recorded.
const IMPORT_THUMB = /\/vi\/[\w-]{11}\/mqdefault\.jpg$/;

export const originOf = (p: PlayDoc): PlayOrigin => cleanOrigin(p.origin) ?? (IMPORT_THUMB.test(p.track?.thumb ?? '') ? 'import' : 'lomu');
export const sourceOfPlay = (p: PlayDoc): PlaySource | undefined => cleanSource(p.src);
export const groupOfPlay = (p: PlayDoc): SourceGroup => groupOf(sourceOfPlay(p));

// n, done and skip are weighted by age (half-life halfLifeDays); count is the plain number of plays.
export type Rates = { n: number; done: number; skip: number; count: number };
export type SignalModel = {
  stats: Record<SourceGroup, Rates>;
  overall: Rates;
  // Calibration per group for a finished play and for a skip (1 when there is nothing to learn from).
  factor: Record<SourceGroup, { finish: number; skip: number }>;
  // The weight of a finished play and of a skip per group, before the discount for imported plays.
  finish: Record<SourceGroup, number>;
  skip: Record<SourceGroup, number>;
  weight: (p: PlayDoc) => { finish: number; skip: number };
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

// Smoothed rate: a source with few plays reads as the account's overall rate, which reads as 1/2 with no data at all.
const smooth = (hits: number, n: number, toward: number, k: number) => (hits + k * toward) / (n + k);

function surprisalRatio(p: number, base: number, tune: SignalTuning): number {
  const info = (x: number) => -Math.log(clamp(x, 1e-3, 1 - 1e-3));
  const ratio = info(p) / info(base);
  return clamp(Math.pow(ratio, tune.calibrate), tune.range[0], tune.range[1]);
}

export function signalModel(plays: PlayDoc[], now: number, tune: SignalTuning = SIGNALS): SignalModel {
  const empty = (): Rates => ({ n: 0, done: 0, skip: 0, count: 0 });
  const stats = Object.fromEntries(GROUPS.map((g) => [g, empty()])) as Record<SourceGroup, Rates>;
  const overall = empty();
  for (const p of plays) {
    const g = groupOfPlay(p);
    const w = Math.pow(0.5, Math.max(0, now - p.at) / DAY / tune.halfLifeDays);
    // Unknown plays are counted for the report but say nothing about this account's habits per source.
    for (const r of g === 'unknown' ? [stats[g]] : [stats[g], overall]) {
      r.count++;
      r.n += w;
      if (p.completed) r.done += w;
      else if (p.skipped) r.skip += w;
    }
  }
  const baseDone = smooth(overall.done, overall.n, 0.5, tune.prior);
  const baseSkip = smooth(overall.skip, overall.n, 0.5, tune.prior);
  const factor = Object.fromEntries(
    GROUPS.map((g) => {
      const r = stats[g];
      if (g === 'unknown' || !r.n || !tune.calibrate) return [g, { finish: 1, skip: 1 }];
      const done = smooth(r.done, r.n, baseDone, tune.prior);
      const skip = smooth(r.skip, r.n, baseSkip, tune.prior);
      return [g, { finish: g === 'organic' ? 1 : surprisalRatio(done, baseDone, tune), skip: surprisalRatio(skip, baseSkip, tune) }];
    }),
  ) as SignalModel['factor'];
  const finishOf = (g: SourceGroup) => {
    const w = tune.finish[g] * factor[g].finish;
    return g === 'editorial' || g === 'programmed' ? Math.min(tune.finish.organic, w) : w;
  };
  const finish = Object.fromEntries(GROUPS.map((g) => [g, finishOf(g)])) as Record<SourceGroup, number>;
  const skip = Object.fromEntries(GROUPS.map((g) => [g, tune.skip[g] * factor[g].skip])) as Record<SourceGroup, number>;
  const weight = (p: PlayDoc) => {
    const g = groupOfPlay(p);
    const trust = originOf(p) === 'lomu' ? 1 : tune.imported;
    return { finish: finish[g] * trust, skip: skip[g] * trust };
  };
  return { stats, overall, factor, finish, skip, weight };
}

// A plain-numbers view for the profile endpoint and the evaluation report.
export function describeSignals(m: SignalModel) {
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return GROUPS.filter((g) => m.stats[g].count > 0).map((g) => {
    const s = m.stats[g];
    return {
      group: g,
      plays: s.count,
      finishRate: s.n ? r2(s.done / s.n) : null,
      skipRate: s.n ? r2(s.skip / s.n) : null,
      finishWeight: r2(m.finish[g]),
      skipWeight: r2(m.skip[g]),
    };
  });
}
