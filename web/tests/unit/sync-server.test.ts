import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let sync: typeof import('@/server/sync');
let auth: typeof import('@/server/auth');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lomu-test-'));

beforeAll(async () => {
  process.env.LOMU_DATA_DIR = dir;
  sync = await import('@/server/sync');
  auth = await import('@/server/auth');
});
afterAll(async () => {
  (await import('@/server/db')).closeDb();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

describe('sync log', () => {
  it('assigns increasing seq and pulls incrementally', () => {
    const r1 = sync.push(1, [{ kind: 'like', key: 'a', value: { x: 1 }, updated: 100 }]);
    const r2 = sync.push(1, [{ kind: 'like', key: 'b', value: { x: 2 }, updated: 100 }]);
    expect(r2.seq).toBeGreaterThan(r1.seq);
    const since = sync.pull(1, r1.seq);
    expect(since.docs.map((d) => d.key)).toEqual(['b']);
    expect(sync.pull(1, 0).docs).toHaveLength(2);
  });

  it('last write wins by updated timestamp', () => {
    sync.push(1, [{ kind: 'playlist', key: 'p', value: { name: 'new' }, updated: 200 }]);
    const stale = sync.push(1, [{ kind: 'playlist', key: 'p', value: { name: 'old' }, updated: 150 }]);
    expect(stale.applied).toBe(0);
    expect(sync.all(1, 'playlist')[0].value.name).toBe('new');
  });

  it('ignores a write that changes nothing, so re-offering a whole library does not re-stamp it', () => {
    const first = sync.push(1, [{ kind: 'saved', key: 's1', value: { a: 1 }, updated: 400 }]);
    const again = sync.push(1, [{ kind: 'saved', key: 's1', value: { a: 1 }, updated: 400 }]);
    expect(first.applied).toBe(1);
    expect(again.applied).toBe(0);
    expect(again.seq).toBe(first.seq);
    expect(sync.push(1, [{ kind: 'saved', key: 's1', value: { a: 2 }, updated: 400 }]).applied).toBe(1);
  });

  it('keeps the first copy of a play when a client re-sends it under the same key and time', () => {
    const heard = { track: { kind: 'song', id: 't', title: 't', artists: [], via: 'discovery' }, at: 500, playedMs: 200_000, completed: true, skipped: false, src: 'mix', dev: 'web' };
    expect(sync.push(1, [{ kind: 'play', key: '500:t', value: heard, updated: 500 }]).applied).toBe(1);
    const resent = { ...heard, track: { ...heard.track, via: undefined }, src: undefined, dev: 'android' };
    expect(sync.push(1, [{ kind: 'play', key: '500:t', value: resent, updated: 500 }]).applied).toBe(0);
    expect(sync.all(1, 'play').find((d) => d.key === '500:t')!.value).toMatchObject({ src: 'mix', dev: 'web', track: { via: 'discovery' } });
    expect(sync.push(1, [{ kind: 'play', key: '500:t', value: null, updated: 900, deleted: true }]).applied).toBe(1);
    expect(sync.all(1, 'play').find((d) => d.key === '500:t')).toBeUndefined();
  });

  it('tombstones propagate and hide from live queries', () => {
    sync.push(1, [{ kind: 'like', key: 'a', value: null, updated: 300, deleted: true }]);
    const docs = sync.pull(1, 0).docs;
    expect(docs.find((d) => d.key === 'a')!.deleted).toBe(true);
    expect(sync.all(1, 'like').map((d) => d.key)).toEqual(['b']);
  });

  it('rejects unknown kinds and oversized keys', () => {
    const r = sync.push(1, [
      { kind: 'nope', key: 'x', value: 1, updated: 1 },
      { kind: 'like', key: 'k'.repeat(300), value: 1, updated: 1 },
    ]);
    expect(r.applied).toBe(0);
  });

  it('notifies listeners when something changed', () => {
    let seen = 0;
    const off = sync.onChange(1, (s) => (seen = s));
    const r = sync.push(1, [{ kind: 'search', key: 'q', value: 'x', updated: 5 }]);
    off();
    expect(seen).toBe(r.seq);
  });
});

const LO = { id: 1, username: 'lo', role: 'admin' as const };

describe('auth', () => {
  it('creates one owner and checks the password', async () => {
    expect(auth.hasOwner()).toBe(false);
    await expect(auth.createOwner('lo', 'short')).rejects.toThrow();
    await auth.createOwner('lo', 'correct horse battery');
    expect(auth.hasOwner()).toBe(true);
    await expect(auth.createOwner('other', 'another password')).rejects.toThrow('already set up');
    expect(await auth.checkPassword('lo', 'correct horse battery')).toBeTruthy();
    expect(await auth.checkPassword('LO', 'correct horse battery')).toBeTruthy();
    expect(await auth.checkPassword('lo', 'wrong password')).toBeNull();
    expect(await auth.checkPassword('nobody', 'correct horse battery')).toBeNull();
  });

  it('signs verifiable tokens and rejects tampered ones', () => {
    const t = auth.issueTokens(LO);
    expect(auth.verify(t.access)?.sub).toBe('lo');
    const [h, b, s] = t.access.split('.');
    const forged = `${h}.${Buffer.from(JSON.stringify({ sub: 'evil', exp: 9e9 })).toString('base64url')}.${s}`;
    expect(auth.verify(forged)).toBeNull();
    expect(auth.verify(`${h}.${b}.`)).toBeNull();
    expect(auth.verify('garbage')).toBeNull();
  });

  it('rotates refresh tokens: a used one works again only from the same device and only for a few seconds', () => {
    const t = auth.issueTokens(LO);
    const next = auth.rotate(t.refresh);
    expect(next).not.toBeNull();
    expect(auth.rotate(t.refresh, 'android')).toBeNull();
    expect(auth.rotate(t.refresh)).not.toBeNull();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 11_000);
    try {
      expect(auth.rotate(t.refresh)).toBeNull();
      expect(auth.rotate(next!.refresh)).not.toBeNull();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('sync document shape', () => {
  it('skips anything that is not a proper document and never throws', () => {
    const before = sync.currentSeq(1);
    const r = sync.push(1, [
      null as never,
      'text' as never,
      42 as never,
      [] as never,
      { kind: 'like', key: 'a\u0000b', value: { x: 1 }, updated: 1 },
      { kind: 'like', key: 'arr', value: [1, 2], updated: 1 },
      { kind: 'like', key: 'num', value: 5, updated: 1 },
      { kind: 'like', key: 'str', value: '<img src=x onerror=alert(1)>', updated: 1 },
      { kind: { toString: () => 'like' } as never, key: 'obj', value: { x: 1 }, updated: 1 },
      { kind: 'like', key: { a: 1 } as never, value: { x: 1 }, updated: 1 },
    ]);
    expect(r.applied).toBe(0);
    expect(sync.currentSeq(1)).toBe(before);
  });

  it('still stores a normal object and a search string', () => {
    const r = sync.push(1, [
      { kind: 'like', key: 'shape-ok', value: { at: 1, track: { id: 'x' } }, updated: 9 },
      { kind: 'search', key: 'shape-q', value: 'hello', updated: 9 },
    ]);
    expect(r.applied).toBe(2);
  });
});
