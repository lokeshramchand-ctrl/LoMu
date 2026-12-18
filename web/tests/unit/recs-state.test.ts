import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lomu-recs-state-'));
let sync: typeof import('@/server/sync');
let st: typeof import('@/server/recs-state');

beforeAll(async () => {
  process.env.LOMU_DATA_DIR = dir;
  sync = await import('@/server/sync');
  st = await import('@/server/recs-state');
});
afterAll(async () => {
  const db = await import('@/server/db');
  await db.backupNow();
  db.closeDb();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

const song = (id: string) => ({ kind: 'song', id, title: id, artists: [{ name: 'A' }] });
const play = (id: string, at: number) => ({ kind: 'play', key: `${at}:${id}`, value: { track: song(id), at, playedMs: 1, completed: true, skipped: false }, updated: at });

describe('synced exposure memory', () => {
  it('merges per song, keeping the newer showing, so an offline build never wipes the other side', () => {
    const doc = (value: unknown, updated: number) => ({ kind: 'rec_profile', key: 'exposure', value, updated });
    sync.push(9, [doc({ hubOnly: [2, 100, 105], both: [1, 100, 100] }, 1000)]);
    sync.push(9, [doc({ pcOnly: [1, 104, 104], both: [3, 100, 103] }, 500)]);
    expect(sync.one(9, 'rec_profile', 'exposure')).toEqual({ hubOnly: [2, 100, 105], both: [3, 100, 103], pcOnly: [1, 104, 104] });

    sync.applyRemote(9, [doc({ both: [1, 101, 101], newer: [1, 106, 106], bad: 'x' }, 200)]);
    expect(sync.one(9, 'rec_profile', 'exposure')).toEqual({ hubOnly: [2, 100, 105], both: [3, 100, 103], pcOnly: [1, 104, 104], newer: [1, 106, 106] });

    const seq = sync.currentSeq(9);
    sync.applyRemote(9, [doc({ hubOnly: [2, 100, 105] }, 1000)]);
    expect(sync.currentSeq(9)).toBe(seq);
  });
});

describe('incremental recs state', () => {
  it('reads only what changed since the last look, and follows deletes, blocks, likes and snoozes', async () => {
    sync.push(1, [play('a', 100), play('b', 200), { kind: 'search', key: 'q', value: 'x', updated: 1 }]);
    const s1 = await st.recsState(1);
    expect(st.playsOf(s1).map((p) => p.track.id)).toEqual(['b', 'a']);
    const v1 = s1.version;

    sync.push(1, [{ kind: 'queue', key: 'current', value: { tracks: [] }, updated: 5 }]);
    expect((await st.recsState(1)).version).toBe(v1);

    sync.push(1, [
      play('c', 300),
      { kind: 'play', key: '100:a', value: null, updated: 400, deleted: true },
      { kind: 'block', key: 'meh', value: { name: 'Meh', at: 1 }, updated: 1 },
      { kind: 'like', key: 'c', value: { track: song('c'), at: 300 }, updated: 300 },
      { kind: 'snooze', key: 'b', value: { until: Date.now() + 60_000, at: 1 }, updated: 1 },
      { kind: 'snooze', key: 'old', value: { until: 5, at: 1 }, updated: 1 },
    ]);
    const s2 = await st.recsState(1);
    expect(s2.version).toBeGreaterThan(v1);
    expect(st.playsOf(s2).map((p) => p.track.id)).toEqual(['c', 'b']);
    expect([...s2.blocked]).toEqual(['meh']);
    expect(st.likesOf(s2).map((l) => l.track.id)).toEqual(['c']);
    expect([...st.snoozedNow(s2)]).toEqual(['b']);

    sync.push(1, [{ kind: 'block', key: 'meh', value: null, updated: 2, deleted: true }]);
    expect([...(await st.recsState(1)).blocked]).toEqual([]);
  });

  it('shares one load between concurrent callers and keeps accounts apart', async () => {
    sync.push(2, [play('z', 1)]);
    const [a, b] = await Promise.all([st.recsState(2), st.recsState(2)]);
    expect(a).toBe(b);
    expect(st.playsOf(a).map((p) => p.track.id)).toEqual(['z']);
    expect(st.playsOf(await st.recsState(1)).map((p) => p.track.id)).not.toContain('z');
  });

  it('pages through a long history without losing rows', async () => {
    const docs = Array.from({ length: 4000 }, (_, i) => play('h' + i, 10_000 + i));
    sync.push(3, docs);
    sync.push(3, docs.map((d) => ({ ...d, key: d.key + 'x', updated: d.updated + 5000 })));
    const s = await st.recsState(3);
    expect(s.plays.size).toBe(8000);
    expect(st.playsOf(s)[0].at).toBe(13_999);
  });
});
