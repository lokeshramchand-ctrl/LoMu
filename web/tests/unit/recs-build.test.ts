import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('@/server/catalog', () => ({
  radio: async () => [],
  explore: async () => ({ trending: [], newReleases: [], shelves: [] }),
}));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lomu-recs-build-'));
let sync: typeof import('@/server/sync');
let recs: typeof import('@/server/recs');

beforeAll(async () => {
  process.env.LOMU_DATA_DIR = dir;
  sync = await import('@/server/sync');
  recs = await import('@/server/recs');
});
afterAll(async () => {
  (await import('@/server/db')).closeDb();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

const song = (id: string, artist: string) => ({ kind: 'song', id, title: id, artists: [{ name: artist }] });

describe('building the home shelves', () => {
  it('an account with only skips gets shelves, not an error', async () => {
    const at = Date.now() - 60_000;
    sync.push(1, [1, 2, 3].map((i) => ({ kind: 'play', key: `${at - i}:s${i}`, value: { track: song('s' + i, 'Skipper'), at: at - i, playedMs: 5000, completed: false, skipped: true }, updated: at - i })));
    await expect(recs.buildMixes(1, -330)).resolves.toBeInstanceOf(Array);
  });

  it('radio refills leave out an artist blocked a moment ago', async () => {
    const at = Date.now() - 60_000;
    sync.push(2, [{ kind: 'play', key: `${at}:k1`, value: { track: song('k1', 'Kept'), at, playedMs: 200000, completed: true, skipped: false }, updated: at }]);
    await recs.userAffinity(2);
    sync.push(2, [{ kind: 'block', key: 'gone', value: { name: 'Gone', at }, updated: at }]);
    const catalog = await import('@/server/catalog');
    vi.spyOn(catalog, 'radio').mockResolvedValue([song('a1', 'Gone'), song('a2', 'Kept'), song('a3', 'Other')] as never);
    const ids = (await recs.nextUp(2, 'seed0000001')).map((t) => t.id);
    expect(ids).toContain('a3');
    expect(ids).not.toContain('a1');
  });

  it('a song saved as Unknown gets its real title and artist back', async () => {
    const at = Date.now() - 60_000;
    const nameless = { kind: 'song', id: 'A_l9IDR3bDE', title: 'Unknown', artists: [] };
    sync.push(3, [{ kind: 'play', key: `${at}:A_l9IDR3bDE`, value: { track: nameless, at, playedMs: 200000, completed: true, skipped: false }, updated: at }]);
    vi.spyOn(await import('@/server/catalog'), 'radio').mockResolvedValue([{ ...song('A_l9IDR3bDE', 'ananya'), title: 'moonlight' }] as never);
    const repeat = (await recs.buildMixes(3, -330)).find((s) => s.title === 'On Repeat');
    expect(repeat?.items[0]).toMatchObject({ title: 'moonlight', artists: [{ name: 'ananya' }], via: 'repeat' });
  });
});
