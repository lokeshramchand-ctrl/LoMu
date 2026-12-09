import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanDevice, cleanOrigin, cleanSource, deviceOfPlatform, groupOf, playSource, sourceOf, spotifyStart } from '@/lib/playsource';
import { extendedPlays, readSpotify, type SpotifyExtendedRow } from '@/lib/spotify';

describe('play sources', () => {
  it('maps the queue sources the web player uses to categories', () => {
    expect(sourceOf('search:arijit singh')).toBe('search');
    for (const raw of ['liked', 'history', 'user:p1', 'wrapped', 'insights']) expect(sourceOf(raw)).toBe('library');
    expect(sourceOf('album:MPREb_1')).toBe('album');
    expect(sourceOf('artist:UC1')).toBe('artist');
    expect(sourceOf('playlist:PL1')).toBe('playlist');
    expect(sourceOf('explore:trending')).toBe('explore');
    expect(sourceOf('home-mix')).toBe('mix');
    expect(sourceOf('home-onrepeat')).toBe('mix');
    expect(sourceOf('mix:Daily Mix 1')).toBe('mix');
    expect(sourceOf('remote')).toBe('remote');
  });

  it('counts a shelf or list click as a mix only when the song was recommended', () => {
    expect(sourceOf('shelf', true)).toBe('mix');
    expect(sourceOf('shelf')).toBe('explore');
    expect(sourceOf('list', true)).toBe('mix');
    expect(sourceOf('list')).toBe('other');
    expect(sourceOf(null)).toBe('other');
  });

  it('attributes what the player plays: autoplay to the radio, a radio seed to the listener, the rest to its queue', () => {
    const song = { id: 's1' };
    const rec = { id: 's2', via: 'discovery' };
    expect(playSource('album:A1', song, true)).toBe('radio');
    expect(playSource('radio:s1', song, false)).toBe('other');
    expect(playSource('radio:s2', rec, false)).toBe('mix');
    // After a reload the autoplay set is empty, but the queue still says the radio picked the songs after the seed.
    expect(playSource('radio:s1', rec, false)).toBe('radio');
    expect(playSource('album:A1', song, false)).toBe('album');
    expect(playSource('shelf', rec, false)).toBe('mix');
    expect(playSource(null, song, false)).toBe('other');
  });

  it('groups sources by who chose the song', () => {
    expect(groupOf('search')).toBe('organic');
    expect(groupOf('album')).toBe('organic');
    expect(groupOf('playlist')).toBe('editorial');
    expect(groupOf('radio')).toBe('programmed');
    expect(groupOf('mix')).toBe('programmed');
    expect(groupOf('other')).toBe('unknown');
    expect(groupOf(undefined)).toBe('unknown');
  });

  it('only trusts known values from clients', () => {
    expect(cleanSource('radio')).toBe('radio');
    expect(cleanSource('RADIO')).toBeUndefined();
    expect(cleanSource({ src: 'radio' })).toBeUndefined();
    expect(cleanDevice('android')).toBe('android');
    expect(cleanDevice('toaster')).toBeUndefined();
    expect(cleanOrigin('spotify')).toBe('spotify');
    expect(cleanOrigin(1)).toBeUndefined();
  });

  it('reads how a Spotify play started and on what device', () => {
    expect(spotifyStart('clickrow')).toBe('library');
    expect(spotifyStart('backbtn')).toBe('library');
    expect(spotifyStart('trackdone')).toBe('other');
    expect(spotifyStart('fwdbtn')).toBe('other');
    expect(spotifyStart(null)).toBe('other');
    expect(deviceOfPlatform('Android OS 13 API 33 (samsung, SM-G991B)')).toBe('android');
    expect(deviceOfPlatform('iOS 16.1 (iPhone14,2)')).toBe('ios');
    expect(deviceOfPlatform('web_player windows 10;chrome 108')).toBe('web');
    expect(deviceOfPlatform('Windows 10 (10.0.19045; x64)')).toBe('desktop');
    expect(deviceOfPlatform('OS X 13.0.1 [x86 8]')).toBe('desktop');
    expect(deviceOfPlatform('Partner sonos_one')).toBe('other');
  });
});

const row = (ts: string, track: string | null, artist: string | null, ms: number, start: string, end: string, extra: Partial<SpotifyExtendedRow> = {}): SpotifyExtendedRow => ({
  ts,
  ms_played: ms,
  platform: 'Android OS 13 API 33',
  master_metadata_track_name: track,
  master_metadata_album_artist_name: artist,
  reason_start: start,
  reason_end: end,
  ...extra,
});

describe('Spotify Extended Streaming History', () => {
  it('keeps how each song started, the device and whether it ran to its end', () => {
    const plays = extendedPlays([
      row('2024-03-01T10:03:30Z', 'Song A', 'Artist A', 210_000, 'clickrow', 'trackdone'),
      row('2024-03-01T10:04:00Z', 'Song B', 'Artist B', 12_000, 'trackdone', 'fwdbtn', { platform: 'iOS 17.2 (iPhone15,3)' }),
      row('2024-03-01T11:00:00Z', 'Secret', 'Artist C', 200_000, 'clickrow', 'trackdone', { incognito_mode: true }),
      row('2024-03-01T12:00:00Z', null, null, 900_000, 'clickrow', 'trackdone'),
    ]);
    expect(plays.map((p) => p.track)).toEqual(['Song A', 'Song B']);
    expect(plays[0]).toMatchObject({ artist: 'Artist A', start: Date.parse('2024-03-01T10:03:30Z') - 210_000, ms: 210_000, src: 'library', dev: 'android', done: true });
    expect(plays[1]).toMatchObject({ src: 'other', dev: 'ios', done: false });
  });

  let dir = '';
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it('prefers the extended files over the basic ones when an export has both', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lomu-spotify-'));
    fs.writeFileSync(path.join(dir, 'StreamingHistory_music_0.json'), JSON.stringify([{ endTime: '2024-03-01 10:03', artistName: 'Basic', trackName: 'Only Basic', msPlayed: 200_000 }]));
    fs.mkdirSync(path.join(dir, 'Spotify Extended Streaming History'));
    fs.writeFileSync(
      path.join(dir, 'Spotify Extended Streaming History', 'Streaming_History_Audio_2024.json'),
      JSON.stringify([row('2024-03-01T10:03:30Z', 'Song A', 'Artist A', 210_000, 'clickrow', 'trackdone'), row('2024-03-01T10:03:30Z', 'Song A', 'Artist A', 210_000, 'clickrow', 'trackdone')]),
    );
    const read = readSpotify(dir);
    expect(read.extended).toBe(true);
    expect(read.plays.map((p) => p.track)).toEqual(['Song A']);
    expect(read.plays[0].done).toBe(true);
  });

  it('falls back to the basic files, which carry no source', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lomu-spotify-'));
    fs.writeFileSync(path.join(dir, 'StreamingHistory_music_0.json'), JSON.stringify([{ endTime: '2024-03-01 10:03', artistName: 'Basic', trackName: 'Only Basic', msPlayed: 200_000 }]));
    const read = readSpotify(dir);
    expect(read.extended).toBe(false);
    expect(read.plays).toEqual([{ artist: 'Basic', track: 'Only Basic', start: Date.UTC(2024, 2, 1, 10, 3) - 200_000, ms: 200_000 }]);
  });
});
