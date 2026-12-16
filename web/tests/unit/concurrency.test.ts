import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let sync: typeof import('@/server/sync');
let auth: typeof import('@/server/auth');
let connect: typeof import('@/server/connect');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lomu-race-test-'));

beforeAll(async () => {
  process.env.LOMU_DATA_DIR = dir;
  sync = await import('@/server/sync');
  auth = await import('@/server/auth');
  connect = await import('@/server/connect');
  await auth.createOwner('racer', 'a decent password');
});
afterAll(async () => {
  (await import('@/server/db')).closeDb();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

describe('races', () => {
  it('a burst of parallel wrong logins is still held to the per-name limit', async () => {
    const { POST } = await import('@/app/api/auth/login/route');
    const login = () =>
      POST(new Request('http://x/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'racer', password: 'wrong password' }) }));
    const codes = (await Promise.all(Array.from({ length: 25 }, login))).map((r) => r.status);
    expect(codes.filter((c) => c === 401)).toHaveLength(10);
    expect(codes.filter((c) => c === 429)).toHaveLength(15);
  }, 30_000);

  it('only accounts for the pusher own writes when another device wrote in between', () => {
    sync.push(1, [{ kind: 'like', key: 'a', value: { v: 1 }, updated: 10 }]);
    const mine = sync.currentSeq(1);
    sync.push(1, [{ kind: 'like', key: 'other1', value: { v: 1 }, updated: 10 }, { kind: 'like', key: 'other2', value: { v: 1 }, updated: 10 }]);
    const res = sync.push(1, [
      { kind: 'like', key: 'a', value: { v: 1 }, updated: 10 },
      { kind: 'like', key: 'b', value: { v: 1 }, updated: 10 },
    ]);
    expect(res.before).not.toBe(mine);
    expect(sync.pull(1, mine).docs.map((d) => d.key)).toEqual(['other1', 'other2', 'b']);
  });

  it('caps timestamps from a device whose clock runs ahead', () => {
    sync.push(1, [{ kind: 'like', key: 'future', value: { v: 1 }, updated: Date.now() + 86_400_000 }]);
    expect(sync.pull(1, 0).docs.find((d) => d.key === 'future')!.updated).toBeLessThanOrEqual(Date.now() + 5 * 60_000);
  });

  it('an old connection closing after a revoke leaves the new room alone', () => {
    vi.useFakeTimers();
    try {
      const old = connect.connect(7, 'web-gggggggg', 'Web', 'web', () => {});
      connect.revokeDevices(7);
      const fresh = connect.connect(7, 'web-gggggggg', 'Web', 'web', () => {});
      old();
      vi.advanceTimersByTime(10_000);
      expect(connect.snapshot(7).devices.map((d) => d.id)).toEqual(['web-gggggggg']);
      expect(connect.command(7, 'x', 'web-gggggggg', { type: 'pause' })).toBe('ok');
      fresh();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a backed-up connection is not counted as delivered', () => {
    const off = connect.connect(8, 'web-hhhhhhhh', 'Web', 'web', () => false);
    expect(connect.command(8, 'x', 'web-hhhhhhhh', { type: 'pause' })).toBe('offline');
    off();
  });
});
