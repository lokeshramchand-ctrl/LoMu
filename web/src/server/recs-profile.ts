import { cleanDevice, cleanSource, type PlaySource } from '../lib/playsource.ts';
import type { Affinity, LikeDoc, PlayDoc, Shares } from './recs-core.ts';
import { ARMS, posteriorMean, type ArmStats } from './recs-bandit.ts';
import { exposureSummary, type Exposure } from './recs-exposure.ts';
import { describeSignals, originOf } from './recs-signals.ts';

// How the server sees one account: where its plays come from, how much each source counts, how its mixes are
// balanced and how well the recommendations it was given landed. Served by /api/recs/profile.

const HOUR = 3_600_000;
const r2 = (x: number) => Math.round(x * 100) / 100;

const tally = <K extends string>(keys: K[]) => {
  const m = {} as Record<K, number>;
  for (const k of keys) m[k] = (m[k] ?? 0) + 1;
  return m;
};

export type RecsProfile = ReturnType<typeof profileOf>;

export function profileOf(plays: PlayDoc[], likes: LikeDoc[], aff: Affinity, arms: ArmStats, shares: Shares, exposure: Exposure, today: number) {
  const liked = new Set(likes.map((l) => l.track.id));
  const fromMixes = plays.filter((p) => cleanSource(p.src) === 'mix');

  // A new artist found in a mix is kept when the song is liked or played again later, from anywhere.
  const firstTry = new Map<string, number>();
  for (const p of fromMixes) if (p.track?.via === 'discovery') firstTry.set(p.track.id, Math.min(firstTry.get(p.track.id) ?? Infinity, p.at));
  const lastHeard = new Map<string, number>();
  for (const p of plays) if (!p.skipped) lastHeard.set(p.track.id, Math.max(lastHeard.get(p.track.id) ?? 0, p.at));
  let kept = 0;
  for (const [id, at] of firstTry) if (liked.has(id) || (lastHeard.get(id) ?? 0) > at + HOUR) kept++;

  const accept = (list: PlayDoc[]) => (list.length ? r2(list.filter((p) => !p.skipped).length / list.length) : null);
  return {
    model: 'source-aware-v1',
    plays: {
      total: plays.length,
      finished: aff.completedPlays,
      withSource: plays.filter((p) => cleanSource(p.src)).length,
      byOrigin: tally(plays.map(originOf)),
      byDevice: tally(plays.map((p) => cleanDevice(p.dev) ?? 'unknown')),
      bySource: tally(plays.map((p) => (cleanSource(p.src) ?? 'unknown') as PlaySource | 'unknown')),
    },
    signals: describeSignals(aff.signals),
    mix: {
      shares: Object.fromEntries(ARMS.map((a) => [a, r2(shares[a])])),
      arms: ARMS.map((a) => ({ arm: a, plays: r2(arms[a].tries), winRate: r2(posteriorMean(arms[a])) })),
    },
    outcomes: {
      fromMixes: fromMixes.length,
      mixAcceptance: accept(fromMixes),
      radioAcceptance: accept(plays.filter((p) => cleanSource(p.src) === 'radio')),
      discoveriesTried: firstTry.size,
      discoveriesKept: kept,
    },
    exposure: exposureSummary(exposure, today),
    taste: {
      knownArtists: aff.knownArtists.size,
      topArtists: [...aff.artistScore.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, s]) => ({ name, score: r2(s) })),
      skippedLately: aff.skipped.size,
    },
  };
}
