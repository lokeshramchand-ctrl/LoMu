import fs from 'node:fs';
import path from 'node:path';
import { readSpotify, trackKey } from '../src/lib/spotify.ts';
import { parseWatchHistory } from '../src/lib/ytmhistory.ts';
import { BASELINES, DEFAULTS, evaluate, summarize, tune } from '../src/server/recs-eval.ts';
import type { PlayDoc } from '../src/server/recs-core.ts';

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};

const ROOT = path.resolve(process.cwd(), '..');
const source = arg('source', 'both');
const windowDays = Number(arg('window', String(DEFAULTS.windowDays)));
const windows = Number(arg('windows', String(DEFAULTS.windows)));
const COMPLETED_MS = 120_000;
const SKIPPED_MS = 30_000;

const song = (artist: string, title: string) => ({ kind: 'song' as const, id: trackKey({ artist, track: title }), title, artists: [{ name: artist }] });

const plays: PlayDoc[] = [];
if (source === 'spotify' || source === 'both') {
  const dir = arg('spotify', path.join(ROOT, 'Spotify'));
  if (fs.existsSync(dir))
    for (const p of readSpotify(dir).plays) plays.push({ track: song(p.artist, p.track), at: p.start, playedMs: p.ms, completed: p.ms >= COMPLETED_MS, skipped: p.ms < SKIPPED_MS });
}
if (source === 'ytm' || source === 'both') {
  const file = arg('ytm', path.join(ROOT, 'YouTube and YouTube Music', 'history', 'watch-history.html'));
  if (fs.existsSync(file))
    for (const p of parseWatchHistory(fs.readFileSync(file, 'utf8'))) {
      const artist = p.track.artists[0]?.name;
      if (artist) plays.push({ ...p, track: song(artist, p.track.title) });
    }
}
if (!plays.length) {
  console.error('no listening history found; pass --spotify <dir> and/or --ytm <watch-history.html>');
  process.exit(1);
}
plays.sort((a, b) => a.at - b.at);

const day = (t: number) => new Date(t).toISOString().slice(0, 10);
console.log(`source=${source} plays=${plays.length} ${day(plays[0].at)}..${day(plays[plays.length - 1].at)} window=${windowDays}d x ${windows}`);

const opts = { windowDays, windows };
const results = evaluate(plays, [], BASELINES, opts);
if (!results.length) {
  console.error('not enough history for any evaluation window');
  process.exit(1);
}
const s = summarize(results, DEFAULTS.ks);
console.log(`evaluated windows=${s.windows}, share of next-fortnight songs already in history=${(s.reachable * 100).toFixed(0)}%`);

const f = (xs: number[]) => xs.map((x) => x.toFixed(3).padStart(6)).join(' ');
console.log(`\n${'scorer'.padEnd(12)} ${'metric'.padEnd(13)} ${DEFAULTS.ks.map((k) => `@${k}`.padStart(6)).join(' ')}`);
for (const [name, m] of Object.entries(s.scorers))
  for (const [metric, v] of [['recall', m.recall], ['ndcg', m.ndcg], ['artist recall', m.artistRecall]] as const) console.log(`${name.padEnd(12)} ${metric.padEnd(13)} ${f(v)}`);

if (process.argv.includes('--tune')) {
  const t = tune(plays, [], opts);
  console.log(`\ntuning on ${t.tuneWindows} older windows, validating on ${t.validateWindows} newer ones (ndcg@20)`);
  console.log(`default: tune ${t.defaultTuneNdcg.toFixed(3)} validate ${t.defaultValidateNdcg.toFixed(3)}`);
  console.log(`best:    tune ${t.bestTuneNdcg.toFixed(3)} validate ${t.bestValidateNdcg.toFixed(3)}`, JSON.stringify(t.best));
}
