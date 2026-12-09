import { cleanSource } from '../lib/playsource.ts';
import { DEFAULT_SHARES, seeded, type PlayDoc, type Shares } from './recs-core.ts';

// The balance of each account's mixes, learned from how that account answers each kind of recommendation.
//
// Every song in a mix is tagged familiar (one of your favourites), deep (a song you have not played by an artist you
// know) or discovery (an artist new to you). When the listener plays a tagged song from a mix, listening 30 seconds
// or more is a win and a skip is a loss (the reward Spotify's BaRT uses for Home, McInerney et al., RecSys 2018).
// Each arm keeps a Beta posterior over its win rate, with recent plays counting most. Once a day a Thompson sample is
// drawn from each (Chapelle and Li, NIPS 2011) and the default 40/40/20 split is tilted toward the arms that sampled
// above average, within bounds that always leave room for discovery. With no data the samples hover around the prior,
// so a new account gets the default split with a little day-to-day exploration.

const DAY = 86_400_000;

export type Arm = keyof Shares;
export const ARMS: Arm[] = ['familiar', 'deep', 'discovery'];

export type BanditTuning = { mean: number; strength: number; halfLifeDays: number; sensitivity: number; bounds: Record<Arm, [number, number]> };

export const BANDIT: BanditTuning = {
  mean: 0.6,
  strength: 10,
  halfLifeDays: 30,
  sensitivity: 1,
  bounds: { familiar: [0.25, 0.6], deep: [0.2, 0.55], discovery: [0.08, 0.35] },
};

export type ArmStats = Record<Arm, { tries: number; wins: number }>;

export function armStats(plays: PlayDoc[], now: number, tune: BanditTuning = BANDIT): ArmStats {
  const s = Object.fromEntries(ARMS.map((a) => [a, { tries: 0, wins: 0 }])) as ArmStats;
  for (const p of plays) {
    if (cleanSource(p.src) !== 'mix') continue;
    const via = p.track?.via;
    if (via !== 'familiar' && via !== 'deep' && via !== 'discovery') continue;
    const w = Math.pow(0.5, Math.max(0, now - p.at) / DAY / tune.halfLifeDays);
    s[via].tries += w;
    if (!p.skipped) s[via].wins += w;
  }
  return s;
}

function normal(rnd: () => number): number {
  let u = 0;
  while (u === 0) u = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
}

// Marsaglia and Tsang's method; shapes below 1 are boosted.
function gamma(k: number, rnd: () => number): number {
  if (k < 1) return gamma(k + 1, rnd) * Math.pow(Math.max(rnd(), 1e-12), 1 / k);
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do {
      x = normal(rnd);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rnd();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function betaSample(a: number, b: number, rnd: () => number): number {
  const x = gamma(a, rnd);
  const y = gamma(b, rnd);
  return x / (x + y);
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

// Scales the weights so the clamped shares sum to one (bisection on the scale).
export function bounded(raw: number[], bounds: [number, number][]): number[] {
  const total = (k: number) => raw.reduce((s, r, i) => s + clamp(k * r, bounds[i][0], bounds[i][1]), 0);
  let lo = 0;
  let hi = 1;
  while (total(hi) < 1 && hi < 1e9) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (total(mid) < 1) lo = mid;
    else hi = mid;
  }
  const out = raw.map((r, i) => clamp(hi * r, bounds[i][0], bounds[i][1]));
  const sum = out.reduce((a, b) => a + b, 0);
  return out.map((x) => x / sum);
}

export const posteriorMean = (s: { tries: number; wins: number }, tune: BanditTuning = BANDIT) =>
  (tune.mean * tune.strength + s.wins) / (tune.strength + s.tries);

// seed: the account and day, so the same account gets the same split all day and a different draw tomorrow.
export function mixShares(stats: ArmStats, seed: string, tune: BanditTuning = BANDIT): Shares {
  const rnd = seeded('bandit:' + seed);
  const a0 = tune.mean * tune.strength;
  const b0 = (1 - tune.mean) * tune.strength;
  const theta = ARMS.map((arm) => betaSample(a0 + stats[arm].wins, b0 + Math.max(0, stats[arm].tries - stats[arm].wins), rnd));
  const mean = theta.reduce((x, y) => x + y, 0) / theta.length;
  const raw = ARMS.map((arm, i) => DEFAULT_SHARES[arm] * Math.pow(theta[i] / mean, tune.sensitivity));
  const shares = bounded(raw, ARMS.map((arm) => tune.bounds[arm]));
  return Object.fromEntries(ARMS.map((arm, i) => [arm, shares[i]])) as Shares;
}
