import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { affinity, rankCandidates, seeded, type LikeDoc, type PlayDoc } from '@/server/recs-core';
import { spread } from '@/server/recs-spread';
import { forgottenFavorites } from '@/server/recs-moments';
import type { Track } from '@/lib/types';

const FIXTURE = path.resolve(__dirname, '../fixtures/recs-golden.json');
const DAY = 86_400_000;
const MIN = 60_000;

type Input = { now: number; day: string; plays: PlayDoc[]; likes: LikeDoc[]; blocked: string[]; seeds: string[]; cands: Record<string, Track[]>; spread: Track[] };

function makeInput(): Input {
  const now = Date.UTC(2026, 11, 1, 12);
  const names = ['Arijit Singh', 'Anirudh', 'Shreya Ghoshal', 'Pritam', 'Blocked Band', 'Coldplay', 'A. R. Rahman'];
  const track = (id: string, artist: string, duration = 200): Track => ({ kind: 'song', id, title: id, artists: [{ name: artist }], duration });
  const tracks = Array.from({ length: 36 }, (_, i) => track('t' + i, names[i % names.length], i === 25 ? 0 : 180 + i));
  const plays: PlayDoc[] = [];
  tracks.forEach((t, i) => {
    const old = i < 20;
    const finishes = old ? 3 + (i % 2) : (i % 4) + 1;
    for (let k = 0; k < finishes; k++) {
      const age = (old ? 35 + i * 2 : i - 15) * DAY + k * 9 * DAY + i * MIN;
      plays.push({ track: t, at: now - age, playedMs: (t.duration ?? 200) * 1000, completed: true, skipped: false });
    }
    if (i === 3 || (!old && i % 5 === 0)) plays.push({ track: t, at: now - (i + 1) * 3600_000, playedMs: 8000, completed: false, skipped: true });
    if (!old && i % 7 === 3) plays.push({ track: t, at: now - (i - 18) * DAY, playedMs: 60_000, completed: false, skipped: false });
  });
  const likes: LikeDoc[] = [
    { track: tracks[2], at: now - 10 * DAY },
    { track: tracks[10], at: now - 100 * DAY },
    { track: tracks[25], at: now - 3 * DAY },
  ];
  const seeds = ['t21', 't22', 't23', 't26', 't2'];
  const pool = ['Arijit Singh', 'New One', 'New Two', 'Blocked Band', 'Anirudh', 'New Three', 'Coldplay', 'New Four'];
  const cands: Record<string, Track[]> = {};
  seeds.forEach((s, si) => {
    cands[s] = Array.from({ length: 12 }, (_, j) => {
      const shared = j % 3 === 0 ? `c${j}` : `c${si}_${j}`;
      return track(j === 4 ? 't0' : shared, pool[(si + j) % pool.length]);
    });
  });
  const spreadList = Array.from({ length: 30 }, (_, i) => track('x' + i, 'S' + (i % 3 === 0 ? 0 : i % 11)));
  return { now, day: '2026-12-01', plays, likes, blocked: ['blocked band'], seeds, cands, spread: spreadList };
}

function compute(input: Input) {
  const aff = affinity(input.plays, input.likes, input.now, new Set(input.blocked));
  const byId = new Map(aff.topTracks.concat(aff.positives).map((t) => [t.id, t]));
  const seeds = input.seeds.map((id) => byId.get(id) ?? input.plays.find((p) => p.track.id === id)!.track);
  const sortedObj = (m: Map<string, number>) => Object.fromEntries([...m].sort((a, b) => a[0].localeCompare(b[0])));
  return {
    trackScore: sortedObj(aff.trackScore),
    artistScore: sortedObj(aff.artistScore),
    topTracks: aff.topTracks.map((t) => t.id),
    favorites: aff.favorites.map((t) => t.id),
    skipped: [...aff.skipped].sort(),
    heavilyPlayed: [...aff.heavilyPlayed].sort(),
    knownArtists: [...aff.knownArtists].sort(),
    ranked: rankCandidates(seeds, new Map(Object.entries(input.cands)), aff).map((t) => t.id),
    forgotten: forgottenFavorites(aff, input.now, input.day).map((t) => t.id),
    spread: spread(input.spread).map((t) => t.id),
    rng: Array.from({ length: 5 }, seeded('ff:' + input.day)),
  };
}

describe('golden recommendation fixture shared with Android', () => {
  it('matches the scores and lists the Android tests check', () => {
    if (process.env.UPDATE_GOLDEN === '1') {
      const input = makeInput();
      fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
      fs.writeFileSync(FIXTURE, JSON.stringify({ input, expected: compute(input) }, null, 1) + '\n');
    }
    const { input, expected } = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
    expect(input).toEqual(JSON.parse(JSON.stringify(makeInput())));
    const got = compute(input);
    for (const k of ['trackScore', 'artistScore'] as const) {
      expect(Object.keys(got[k])).toEqual(Object.keys(expected[k]));
      for (const [id, v] of Object.entries(got[k])) expect(v).toBeCloseTo(expected[k][id], 9);
    }
    const { trackScore, artistScore, ...lists } = got;
    void trackScore;
    void artistScore;
    for (const [k, v] of Object.entries(lists)) expect(v, k).toEqual(expected[k]);
    expect(expected.forgotten.length).toBeGreaterThanOrEqual(10);
    expect(expected.skipped.length).toBeGreaterThan(0);
    expect(expected.ranked).not.toContain('t0');
  });
});
