import fs from 'node:fs';
import path from 'node:path';
import { readSpotify, trackKey } from '../src/lib/spotify.ts';
import { parseWatchHistory } from '../src/lib/ytmhistory.ts';
import { BASELINES, DEFAULTS, evaluate, sourceReport, summarize, tune, tuneSignals } from '../src/server/recs-eval.ts';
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
let extended = false;
if (source === 'spotify' || source === 'both') {
  const dir = arg('spotify', path.join(ROOT, 'Spotify'));
  if (fs.existsSync(dir)) {
    const read = readSpotify(dir);
    extended = read.extended;
    for (const p of read.plays) {
      const completed = !!p.done || p.ms >= COMPLETED_MS;
      plays.push({ track: song(p.artist, p.track), at: p.start, playedMs: p.ms, completed, skipped: !completed && p.ms < SKIPPED_MS, origin: 'spotify', src: p.src, dev: p.dev });
    }
  }
}
if (source === 'ytm' || source === 'both') {
  const file = arg('ytm', path.join(ROOT, 'YouTube and YouTube Music', 'history', 'watch-history.html'));
  if (fs.existsSync(file))
    for (const p of parseWatchHistory(fs.readFileSync(file, 'utf8'))) {
      const artist = p.track.artists[0]?.name;
      if (artist) plays.push({ ...p, track: song(artist, p.track.title), origin: 'ytm' });
    }
}
if (!plays.length) {
  console.error('no listening history found; pass --spotify <dir> and/or --ytm <watch-history.html>');
  process.exit(1);
}
plays.sort((a, b) => a.at - b.at);

const day = (t: number) => new Date(t).toISOString().slice(0, 10);
console.log(`source=${source} plays=${plays.length} ${day(plays[0].at)}..${day(plays[plays.length - 1].at)} window=${windowDays}d x ${windows}${extended ? ' (Spotify Extended Streaming History)' : ''}`);

const pct = (x: number | null) => (x === null ? '   -' : `${Math.round(x * 100)}%`.padStart(4));
// Finish and skip rates weigh recent plays most (half-life 120 days), as the model does.
console.log(`\n${'source group'.padEnd(13)} ${'plays'.padStart(7)} finish  skip  finish weight  skip weight`);
for (const r of sourceReport(plays))
  console.log(`${r.group.padEnd(13)} ${String(r.plays).padStart(7)}   ${pct(r.finishRate)}  ${pct(r.skipRate)}  ${r.finishWeight.toFixed(2).padStart(13)}  ${r.skipWeight.toFixed(2).padStart(11)}`);

const opts = { windowDays, windows };
const results = evaluate(plays, [], BASELINES, opts);
if (!results.length) {
  console.error('not enough history for any evaluation window');
  process.exit(1);
}
const s = summarize(results, DEFAULTS.ks);
console.log(`\nevaluated windows=${s.windows}, share of next-fortnight songs already in history=${(s.reachable * 100).toFixed(0)}%`);

const f = (xs: number[]) => xs.map((x) => x.toFixed(3).padStart(6)).join(' ');
console.log(`\n${'scorer'.padEnd(12)} ${'metric'.padEnd(13)} ${DEFAULTS.ks.map((k) => `@${k}`.padStart(6)).join(' ')}`);
for (const [name, m] of Object.entries(s.scorers))
  for (const [metric, v] of [['recall', m.recall], ['ndcg', m.ndcg], ['artist recall', m.artistRecall], ['diversity', m.diversity]] as const) console.log(`${name.padEnd(12)} ${metric.padEnd(13)} ${f(v)}`);

const report = (label: string, t: { tuneWindows: number; validateWindows: number; defaultTuneNdcg: number; defaultValidateNdcg: number; bestTuneNdcg: number; bestValidateNdcg: number; best: unknown }) => {
  console.log(`\n${label}: tuning on ${t.tuneWindows} older windows, validating on ${t.validateWindows} newer ones (ndcg@20)`);
  console.log(`default: tune ${t.defaultTuneNdcg.toFixed(3)} validate ${t.defaultValidateNdcg.toFixed(3)}`);
  console.log(`best:    tune ${t.bestTuneNdcg.toFixed(3)} validate ${t.bestValidateNdcg.toFixed(3)}`, JSON.stringify(t.best));
};
if (process.argv.includes('--tune')) report('decay and skip weights', tune(plays, [], opts));
if (process.argv.includes('--tune-sources')) report('source weights', tuneSignals(plays, [], opts));
