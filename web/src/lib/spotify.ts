import fs from 'node:fs';
import path from 'node:path';
import { deviceOfPlatform, spotifyStart, type PlayDevice, type PlaySource } from './playsource.ts';

export type SpotifyRow = { endTime: string; artistName: string; trackName: string; msPlayed: number };
// One record of Spotify's Extended Streaming History (Streaming_History_Audio_*.json, formerly endsong_*.json).
export type SpotifyExtendedRow = {
  ts: string;
  ms_played: number;
  platform?: string | null;
  master_metadata_track_name?: string | null;
  master_metadata_album_artist_name?: string | null;
  reason_start?: string | null;
  reason_end?: string | null;
  skipped?: boolean | null;
  shuffle?: boolean | null;
  incognito_mode?: boolean | null;
};
export type Agg = { artist: string; track: string; plays: number; real: number; ms: number };
// src, dev and done are only known from the Extended Streaming History: how the song started, on what, and whether
// it ran to its end.
export type SpotifyPlay = { artist: string; track: string; start: number; ms: number; src?: PlaySource; dev?: PlayDevice; done?: boolean };

export const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\b(feat|ft|with|from|remastered|remaster|version|original|motion picture soundtrack|official|audio|video)\b.*$/, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export const trackKey = (t: { artist: string; track: string }) => `${norm(t.artist)}|${norm(t.track)}`;

const startOf = (r: SpotifyRow) => {
  const m = r.endTime.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - r.msPlayed;
};

const BASIC = /^StreamingHistory(_music)?_?\d+\.json$/;
const EXTENDED = /^(Streaming_History_Audio_.+|endsong_\d+)\.json$/;

// Rows of the Extended Streaming History as plays. Podcast episodes and private-session plays are left out.
export function extendedPlays(rows: SpotifyExtendedRow[]): (SpotifyPlay & { key: string })[] {
  const out: (SpotifyPlay & { key: string })[] = [];
  for (const r of rows) {
    const artist = (r.master_metadata_album_artist_name ?? '').trim();
    const track = (r.master_metadata_track_name ?? '').trim();
    const end = Date.parse(r.ts);
    const ms = Number(r.ms_played) || 0;
    if (!artist || !track || !Number.isFinite(end) || r.incognito_mode) continue;
    out.push({ artist, track, start: end - ms, ms, src: spotifyStart(r.reason_start), dev: deviceOfPlatform(r.platform), done: r.reason_end === 'trackdone', key: `${r.ts}|${artist}|${track}` });
  }
  return out;
}

// Reads a Spotify data export folder. When it holds the Extended Streaming History, that is used (it is complete and
// says how each song started and ended); otherwise the basic StreamingHistory files.
export function readSpotify(dir: string): { tracks: Map<string, Agg>; plays: SpotifyPlay[]; extended: boolean } {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (BASIC.test(e.name) || EXTENDED.test(e.name)) files.push(p);
    }
  };
  walk(dir);
  const ext = files.filter((f) => EXTENDED.test(path.basename(f))).sort();
  const rows: (SpotifyPlay & { key: string })[] = [];
  if (ext.length) for (const f of ext) rows.push(...extendedPlays(JSON.parse(fs.readFileSync(f, 'utf8')) as SpotifyExtendedRow[]));
  else
    for (const f of files.sort())
      for (const r of JSON.parse(fs.readFileSync(f, 'utf8')) as SpotifyRow[]) {
        const start = startOf(r);
        const artist = (r.artistName ?? '').trim();
        const track = (r.trackName ?? '').trim();
        if (start === null || !artist || !track || artist === 'Unknown Artist') continue;
        rows.push({ artist, track, start, ms: r.msPlayed, key: `${r.endTime}|${artist}|${track}` });
      }
  const seen = new Set<string>();
  const tracks = new Map<string, Agg>();
  const plays: SpotifyPlay[] = [];
  for (const { key, ...p } of rows) {
    if (seen.has(key)) continue;
    seen.add(key);
    const k = trackKey(p);
    const a = tracks.get(k) ?? { artist: p.artist, track: p.track, plays: 0, real: 0, ms: 0 };
    a.plays++;
    a.ms += p.ms;
    if (p.ms >= 30_000) a.real++;
    tracks.set(k, a);
    plays.push(p);
  }
  plays.sort((x, y) => x.start - y.start);
  return { tracks, plays, extended: ext.length > 0 };
}
