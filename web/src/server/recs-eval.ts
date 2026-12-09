import { affinity, TUNING, type LikeDoc, type PlayDoc, type Tuning } from './recs-core.ts';
import { describeSignals, FLAT, signalModel, SIGNALS, type SignalTuning } from './recs-signals.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;

export type Scorer = (plays: PlayDoc[], likes: LikeDoc[], now: number) => { tracks: string[]; artists: string[] };

export type Options = { windowDays: number; windows: number; ks: number[]; minTrain: number; minTest: number };
export const DEFAULTS: Options = { windowDays: 14, windows: 12, ks: [10, 20, 50], minTrain: 200, minTest: 5 };

// diversity: distinct lead artists among the top k songs, over k. It shows whether a scorer wins by piling up one artist.
export type Metrics = { recall: number[]; precision: number[]; ndcg: number[]; artistRecall: number[]; diversity: number[] };
export type WindowResult = { index: number; cutoff: number; positives: number; reachable: number; scores: Record<string, Metrics> };

const lead = (p: PlayDoc) => p.track.artists[0]?.name.toLowerCase() ?? '';

export function popularity(plays: PlayDoc[]): { tracks: string[]; artists: string[] } {
  const t = new Map<string, number>();
  const a = new Map<string, number>();
  for (const p of plays) {
    if (!p.completed) continue;
    t.set(p.track.id, (t.get(p.track.id) ?? 0) + 1);
    if (lead(p)) a.set(lead(p), (a.get(lead(p)) ?? 0) + 1);
  }
  const top = (m: Map<string, number>) => [...m.entries()].sort((x, y) => y[1] - x[1]).map(([k]) => k);
  return { tracks: top(t), artists: top(a) };
}

export function recency(plays: PlayDoc[]): { tracks: string[]; artists: string[] } {
  const t = new Map<string, number>();
  const a = new Map<string, number>();
  for (const p of plays) {
    if (!p.completed) continue;
    t.set(p.track.id, Math.max(t.get(p.track.id) ?? 0, p.at));
    if (lead(p)) a.set(lead(p), Math.max(a.get(lead(p)) ?? 0, p.at));
  }
  const top = (m: Map<string, number>) => [...m.entries()].sort((x, y) => y[1] - x[1]).map(([k]) => k);
  return { tracks: top(t), artists: top(a) };
}

export const affinityScorer =
  (tune: Tuning = TUNING, signals: SignalTuning = SIGNALS): Scorer =>
  (plays, likes, now) => {
    const aff = affinity(plays, likes, now, new Set(), tune, signalModel(plays, now, signals));
    const top = (m: Map<string, number>) => [...m.entries()].filter(([, s]) => s > 0).sort((x, y) => y[1] - x[1]).map(([k]) => k);
    return { tracks: top(aff.trackScore), artists: top(aff.artistScore) };
  };

// ACT-R base-level learning, the memory model Reiter-Haas et al. (RecSys 2021) used to predict music relistening:
// activation is ln of the sum of (time since each play)^-d, a power-law decay over both frequency and recency. The log
// does not change the order, so the sum is ranked directly. Skipped plays are not counted as exposures.
export const actrScorer =
  (d = 0.5): Scorer =>
  (plays, likes, now) => {
    const t = new Map<string, number>();
    const a = new Map<string, number>();
    const add = (m: Map<string, number>, k: string, x: number) => m.set(k, (m.get(k) ?? 0) + x);
    const strength = (at: number) => Math.pow(Math.max(1, (now - at) / HOUR), -d);
    for (const p of plays) {
      if (p.skipped) continue;
      const x = strength(p.at);
      add(t, p.track.id, x);
      for (const ar of p.track.artists) add(a, ar.name.toLowerCase(), x);
    }
    for (const l of likes) add(t, l.track.id, strength(l.at));
    const top = (m: Map<string, number>) => [...m.entries()].sort((x, y) => y[1] - x[1]).map(([k]) => k);
    return { tracks: top(t), artists: top(a) };
  };

// current: the production model, which weighs each play by its source for this account.
// flat: the same model with every play counted the same, as before sources were recorded.
export const BASELINES: Record<string, Scorer> = {
  current: affinityScorer(),
  flat: affinityScorer(TUNING, FLAT),
  actr: actrScorer(),
  popularity: (plays) => popularity(plays),
  recency: (plays) => recency(plays),
};

function measure(ranked: string[], truth: Set<string>, ks: number[]) {
  const recall: number[] = [];
  const precision: number[] = [];
  const ndcg: number[] = [];
  for (const k of ks) {
    const top = ranked.slice(0, k);
    const hits = top.filter((id) => truth.has(id)).length;
    recall.push(truth.size ? hits / truth.size : 0);
    precision.push(top.length ? hits / top.length : 0);
    let dcg = 0;
    top.forEach((id, i) => {
      if (truth.has(id)) dcg += 1 / Math.log2(i + 2);
    });
    let ideal = 0;
    for (let i = 0; i < Math.min(truth.size, k); i++) ideal += 1 / Math.log2(i + 2);
    ndcg.push(ideal ? dcg / ideal : 0);
  }
  return { recall, precision, ndcg };
}

export function evaluate(plays: PlayDoc[], likes: LikeDoc[], scorers: Record<string, Scorer>, opts: Partial<Options> = {}): WindowResult[] {
  const o = { ...DEFAULTS, ...opts };
  const sorted = [...plays].sort((a, b) => a.at - b.at);
  if (!sorted.length) return [];
  const end = sorted[sorted.length - 1].at;
  const span = o.windowDays * DAY;
  const leadOf = new Map(sorted.map((p) => [p.track.id, lead(p)]));
  const out: WindowResult[] = [];
  for (let i = 0; i < o.windows; i++) {
    const hi = end - i * span;
    const cutoff = hi - span;
    const train = sorted.filter((p) => p.at <= cutoff);
    if (train.length < o.minTrain) continue;
    const test = sorted.filter((p) => p.at > cutoff && p.at <= hi && p.completed);
    const seenTracks = new Set(train.filter((p) => p.completed).map((p) => p.track.id));
    const seenArtists = new Set(train.filter((p) => p.completed).map(lead).filter(Boolean));
    const positives = new Set(test.map((p) => p.track.id));
    const truth = new Set([...positives].filter((id) => seenTracks.has(id)));
    const artistTruth = new Set(test.map(lead).filter((a) => a && seenArtists.has(a)));
    if (truth.size < o.minTest) continue;
    const trainLikes = likes.filter((l) => l.at <= cutoff);
    const scores: Record<string, Metrics> = {};
    for (const [name, scorer] of Object.entries(scorers)) {
      const r = scorer(train, trainLikes, cutoff);
      const m = measure(r.tracks, truth, o.ks);
      const diversity = o.ks.map((k) => {
        const top = r.tracks.slice(0, k);
        return top.length ? new Set(top.map((id) => leadOf.get(id) ?? id)).size / top.length : 0;
      });
      scores[name] = { ...m, artistRecall: measure(r.artists, artistTruth, o.ks).recall, diversity };
    }
    out.push({ index: i, cutoff, positives: positives.size, reachable: truth.size, scores });
  }
  return out;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function summarize(results: WindowResult[], ks: number[] = DEFAULTS.ks) {
  const names = Object.keys(results[0]?.scores ?? {});
  const avg = (name: string, pick: (m: Metrics) => number[]) => ks.map((_, i) => mean(results.map((r) => pick(r.scores[name])[i])));
  return {
    windows: results.length,
    reachable: mean(results.map((r) => (r.positives ? r.reachable / r.positives : 0))),
    scorers: Object.fromEntries(
      names.map((n) => [
        n,
        { recall: avg(n, (m) => m.recall), precision: avg(n, (m) => m.precision), ndcg: avg(n, (m) => m.ndcg), artistRecall: avg(n, (m) => m.artistRecall), diversity: avg(n, (m) => m.diversity) },
      ]),
    ),
  };
}

// Tuning on the older half of the windows and confirming on the newer half keeps the grid from fitting noise.
function holdout<T>(grid: T[], scorer: (t: T) => Scorer, plays: PlayDoc[], likes: LikeDoc[], opts: Partial<Options>, isDefault: (t: T) => boolean, metric: number) {
  const base = String(grid.findIndex(isDefault));
  const scorers = Object.fromEntries(grid.map((t, i) => [String(i), scorer(t)]));
  const results = evaluate(plays, likes, scorers, opts);
  const indices = results.map((r) => r.index).sort((a, b) => a - b);
  const recent = new Set(indices.slice(0, Math.ceil(indices.length / 2)));
  const older = results.filter((r) => !recent.has(r.index));
  const newer = results.filter((r) => recent.has(r.index));
  const score = (rs: WindowResult[], name: string) => mean(rs.map((r) => r.scores[name].ndcg[metric]));
  const best = Object.keys(scorers).sort((a, b) => score(older, b) - score(older, a))[0];
  return {
    tuneWindows: older.length,
    validateWindows: newer.length,
    best: grid[Number(best)],
    bestTuneNdcg: score(older, best),
    bestValidateNdcg: score(newer, best),
    defaultTuneNdcg: score(older, base),
    defaultValidateNdcg: score(newer, base),
  };
}

const GRID: { [K in keyof Tuning]?: number[] } = {
  shortDays: [7, 14, 30],
  skipPenalty: [0.6, 1.2, 2.4],
  midWeight: [0.1, 0.25, 0.5],
  likeWeight: [1.5, 3, 5],
};

export function candidates(): Tuning[] {
  let all: Tuning[] = [TUNING];
  for (const [key, values] of Object.entries(GRID) as [keyof Tuning, number[]][]) all = all.flatMap((t) => values.map((v) => ({ ...t, [key]: v })));
  return all;
}

export function tune(plays: PlayDoc[], likes: LikeDoc[], opts: Partial<Options> = {}, metric = 1) {
  const same = (a: Tuning) => (Object.keys(TUNING) as (keyof Tuning)[]).every((k) => a[k] === TUNING[k]);
  return holdout(candidates(), (t) => affinityScorer(t), plays, likes, opts, same, metric);
}

// The source weights only matter for plays that say where they came from (LoMu plays, or a Spotify Extended
// Streaming History), so this grid is for histories that have them.
export function signalCandidates(): SignalTuning[] {
  const out: SignalTuning[] = [];
  for (const programmed of [0.5, 0.7, 1])
    for (const organicSkip of [0.25, 0.5, 1])
      for (const calibrate of [0, 1])
        out.push({ ...SIGNALS, finish: { ...SIGNALS.finish, programmed }, skip: { ...SIGNALS.skip, organic: organicSkip }, calibrate });
  return out;
}

export function tuneSignals(plays: PlayDoc[], likes: LikeDoc[], opts: Partial<Options> = {}, metric = 1) {
  const same = (s: SignalTuning) => s.finish.programmed === SIGNALS.finish.programmed && s.skip.organic === SIGNALS.skip.organic && s.calibrate === SIGNALS.calibrate;
  return holdout(signalCandidates(), (s) => affinityScorer(TUNING, s), plays, likes, opts, same, metric);
}

// Where the history's plays came from and how each source reads for this listener.
export const sourceReport = (plays: PlayDoc[], now = plays.reduce((m, p) => Math.max(m, p.at), 0)) => describeSignals(signalModel(plays, now));
