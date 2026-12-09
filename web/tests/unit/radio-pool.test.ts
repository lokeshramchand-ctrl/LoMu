import { describe, expect, it } from 'vitest';
import { createPool, mapLimit } from '@/server/radio-pool';
import { affinity } from '@/server/recs-core';
import { coldShelves, COLD_PLAYS } from '@/server/recs-moments';
import type { ExploreData, Track } from '@/lib/types';

const T = (id: string, artist = 'A'): Track => ({ kind: 'song', id, title: id, artists: [{ name: artist }] });

describe('radio pool', () => {
  it('never runs more fetches at once than the concurrency limit', async () => {
    let live = 0;
    let peak = 0;
    await mapLimit(Array.from({ length: 20 }, (_, i) => i), 4, async () => {
      peak = Math.max(peak, ++live);
      await new Promise((r) => setTimeout(r, 2));
      live--;
    });
    expect(peak).toBe(4);
  });

  it('spends the budget on cold seeds, skips the rest and drips them in later', async () => {
    const warm = new Set<string>(['w']);
    const calls: string[] = [];
    const pool = createPool({
      fetch: async (id) => {
        calls.push(id);
        warm.add(id);
        return [T('x' + id), T('y' + id)];
      },
      warm: (id) => warm.has(id),
      concurrency: 2,
      budget: 2,
      dripMs: 0,
      sleep: async () => {},
    });
    const seeds = ['w', 'a', 'b', 'c', 'd'].map((id) => T(id));
    const r = await pool.session().load(seeds, 5);
    expect(r.skipped).toBe(2);
    expect(r.ok).toBe(3);
    expect(r.map.get('c')).toEqual([]);
    expect(calls.slice(0, 3).sort()).toEqual(['a', 'b', 'w']);
    await new Promise((res) => setTimeout(res, 10));
    expect(calls.sort()).toEqual(['a', 'b', 'c', 'd', 'w']);
    const again = await pool.session().load(seeds, 5);
    expect(again.skipped).toBe(0);
  });

  it('counts a failed fetch as empty, not as ok', async () => {
    const pool = createPool({ fetch: async () => { throw new Error('down'); }, warm: () => false, concurrency: 2, budget: 5, dripMs: 0, sleep: async () => {} });
    const r = await pool.session().load([T('a'), T('b')], 5);
    expect(r.ok).toBe(0);
    expect(r.skipped).toBe(0);
  });
});

describe('cold start', () => {
  const ex: ExploreData = {
    trending: [T('t1', 'Hot'), T('t2', 'Blocked'), T('t3', 'Hot')],
    newReleases: [{ kind: 'album', id: 'al', title: 'New', artists: [{ name: 'Z' }] } as never],
    moods: [],
    shelves: [{ title: 'Charts', items: [T('c1'), T('c2'), T('c3')] }, { title: 'Tiny', items: [T('d1')] }],
  };

  it('offers trending, new releases and charts, without blocked artists', () => {
    const shelves = coldShelves(ex, { blocked: new Set(['blocked']) });
    expect(shelves.map((s) => s.title)).toEqual(['Trending now', 'New releases', 'Charts']);
    expect(shelves[0].items.map((i) => i.id)).toEqual(['t1', 't3']);
  });

  it('counts finished plays so the starter shelves fade out', () => {
    const play = (id: string, done: boolean) => ({ track: T(id), at: Date.now(), playedMs: 1, completed: done, skipped: !done });
    const few = affinity([play('a', true), play('b', false)], [], Date.now());
    expect(few.completedPlays).toBe(1);
    const many = affinity(Array.from({ length: COLD_PLAYS }, (_, i) => play('s' + i, true)), [], Date.now());
    expect(many.completedPlays).toBeGreaterThanOrEqual(COLD_PLAYS);
  });
});
