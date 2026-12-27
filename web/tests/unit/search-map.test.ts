import { describe, expect, it } from 'vitest';
import { cardItems, toItem } from '@/server/map';

const run = (text: string, browseId?: string) => ({ text, endpoint: browseId ? { payload: { browseId } } : undefined });
const line = (...runs: ReturnType<typeof run>[]) => ({ title: { runs, text: runs.map((r) => r.text).join('') } });
const song = (id: string, ...runs: ReturnType<typeof run>[]) => ({ item_type: 'song', id, title: id, artists: [], flex_columns: [line(run(id)), line(...runs)] });
const card = (pageType: string, payload: object, contents: unknown[] = []) => ({
  type: 'MusicCardShelf',
  title: { text: 'Coldplay', endpoint: { payload: { ...payload, browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType } } } } },
  subtitle: { text: 'Artist • 495M monthly audience' },
  contents,
});

describe('search results', () => {
  it('an artist card is the top result, and its songs carry that artist', () => {
    const { top, items } = cardItems(card('MUSIC_PAGE_TYPE_ARTIST', { browseId: 'UCcoldplay' }, [song('H3Kzh6RrnMc', run('Song'), run(' • '), run('4:19'))]));
    expect(top).toMatchObject({ kind: 'artist', id: 'UCcoldplay', title: 'Coldplay' });
    expect(items).toMatchObject([{ kind: 'song', id: 'H3Kzh6RrnMc', artists: [{ id: 'UCcoldplay', name: 'Coldplay' }] }]);
  });

  it('a song in an artist card keeps its own artists when it lists them', () => {
    const own = song('PkjaBCLOAec', run('Song'), run(' • '), run('The Chainsmokers', 'UCchain'));
    const { items } = cardItems(card('MUSIC_PAGE_TYPE_ARTIST', { browseId: 'UCcoldplay' }, [own]));
    expect(items).toMatchObject([{ artists: [{ name: 'The Chainsmokers' }] }]);
  });

  it('a song card is the top result', () => {
    expect(cardItems(card('', { videoId: 'kJQP7kiw5Fk' })).top).toMatchObject({ kind: 'song', id: 'kJQP7kiw5Fk' });
  });

  it('a music video card is marked as a video', () => {
    expect(cardItems({ ...card('', { videoId: 'kJQP7kiw5Fk' }), subtitle: { text: 'Video • Luis Fonsi • 9B views' } }).top).toMatchObject({ kind: 'song', video: true });
  });

  it('a podcast episode shows the show, not its date', () => {
    const ep = { ...song('V61NWC0djbc', run('Episode'), run(' • '), run('Mar 30, 2023'), run(' • '), run('Conan', 'MPSPPLx')), item_type: 'non_music_track' };
    expect(toItem(ep)).toMatchObject({ artists: [{ name: 'Conan' }] });
  });
});
