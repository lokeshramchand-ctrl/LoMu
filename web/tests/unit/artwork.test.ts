import { describe, expect, it } from 'vitest';
import { appleArt, cleanTitle, googleArt, pickArtwork, stageArt, type AppleSong } from '@/lib/artwork';

const art = (n: string) => `https://is1-ssl.mzstatic.com/image/thumb/Music/v4/${n}.jpg/100x100bb.jpg`;
const song = (trackName: string, artistName: string, collectionName: string, n: string, secs?: number): AppleSong => ({
  trackName,
  artistName,
  collectionName,
  artworkUrl100: art(n),
  trackTimeMillis: secs ? secs * 1000 : undefined,
});

describe('artwork', () => {
  it('cleans video and feature noise from titles', () => {
    expect(cleanTitle('Hukum (feat. Super Subu) [Official Video]')).toBe('hukum');
    expect(cleanTitle('Yellow - Remastered 2011')).toBe('yellow');
    expect(cleanTitle('Beyoncé')).toBe('beyonce');
  });

  it('picks the studio cover and prefers the matching album', () => {
    const results = [
      song('Yellow (Live)', 'Coldplay', 'Live 2012', 'live'),
      song('Yellow', 'Coldplay', 'Greatest Hits', 'hits', 269),
      song('Yellow', 'Coldplay', 'Parachutes', 'parachutes', 269),
    ];
    expect(pickArtwork(results, { title: 'Yellow', artist: 'Coldplay', album: 'Parachutes', duration: 267 })).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/parachutes.jpg',
    );
  });

  it('matches any credited artist and keeps a live request live', () => {
    const results = [song('Hukum', 'Anirudh Ravichander & Super Subu', 'Jailer', 'jailer'), song('Yellow', 'Coldplay', 'Parachutes', 'p'), song('Yellow (Live)', 'Coldplay', 'Live 2012', 'l')];
    expect(pickArtwork(results, { title: 'Hukum', artist: 'Super Subu, Anirudh Ravichander' })).toContain('jailer');
    expect(pickArtwork(results, { title: 'Yellow (Live)', artist: 'Coldplay' })).toContain('/l.jpg');
  });

  it('tells a lofi flip from the film original and skips compilations', () => {
    const results = [
      song('Kesariya (Lofi Flip)', 'VIBIE, Arijit Singh & Pritam', 'Kesariya (Lofi Flip) - Single', 'lofi'),
      song('Kesariya', 'Pritam, Arijit Singh & Amitabh Bhattacharya', 'Arijit Singh (All Time Hits)', 'hits'),
      song('Kesariya', 'Pritam, Arijit Singh & Amitabh Bhattacharya', 'Brahmastra (Original Motion Picture Soundtrack)', 'film'),
    ];
    expect(pickArtwork(results, { title: 'Kesariya', artist: 'Arijit Singh' })).toContain('/film.jpg');
    expect(pickArtwork(results, { title: 'Kesariya (From "Brahmastra") [Lofi Flip]', artist: 'Arijit Singh' })).toContain('/lofi.jpg');
  });

  it('returns null rather than a wrong cover', () => {
    const results = [song('Yellow', 'Nate & Kalynn', 'Yellow', 'x'), song('Yellow Submarine', 'The Beatles', 'Revolver', 'y'), song('Yellow (Live)', 'Coldplay', 'Live', 'z')];
    expect(pickArtwork(results, { title: 'Yellow', artist: 'Coldplay' })).toBeNull();
    expect(pickArtwork([], { title: 'Yellow', artist: 'Coldplay' })).toBeNull();
  });

  it('never shows a video frame while the real cover is being looked up', () => {
    const frame = 'https://i.ytimg.com/vi/x/hq720.jpg';
    const square = 'https://lh3.googleusercontent.com/abc=w544-h544-l90-rj';
    expect(stageArt(frame, undefined, true)).toBeUndefined();
    expect(stageArt(frame, 'https://a/b.jpg', false)).toBe('https://a/b.jpg/200x200bb.jpg');
    expect(stageArt(frame, null, false)).toBe(frame);
    expect(stageArt(square, undefined, true)).toBe(square);
    expect(stageArt(square, 'https://a/b.jpg', false)).toBe(square);
  });

  it('builds sized URLs', () => {
    expect(appleArt('https://a/b.jpg', 3000)).toBe('https://a/b.jpg/3000x3000bb.jpg');
    expect(googleArt('https://lh3.googleusercontent.com/abc=w544-h544-l90-rj', 1200)).toBe('https://lh3.googleusercontent.com/abc=w1200-h1200-l90-rj');
    expect(googleArt('https://i.ytimg.com/vi/x/hq720.jpg', 1200)).toBe('https://i.ytimg.com/vi/x/hq720.jpg');
  });
});
