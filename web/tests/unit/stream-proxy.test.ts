import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lomu-stream-proxy-'));
let stream: typeof import('@/server/stream');
let yt: typeof import('@/server/yt');

const ID = 'abcdefghijk';
const LEN = 3 * 1024 * 1024 + 123;
const file = Uint8Array.from({ length: LEN }, (_, i) => (i * 7) % 251);
const PIECE = 64 * 1024;

beforeAll(async () => {
  process.env.LOMU_DATA_DIR = dir;
  stream = await import('@/server/stream');
  yt = await import('@/server/yt');
  stream.STREAM_TIMEOUTS.idle = 50;
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  const db = await import('@/server/db');
  await db.backupNow();
  db.closeDb();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

function seed() {
  (globalThis as { __lomuStreams?: Map<string, unknown> }).__lomuStreams!.set(`${ID}:opus`, {
    url: 'https://googlevideo.example/videoplayback',
    mime: 'audio/webm',
    bitrate: 1,
    itag: 251,
    length: LEN,
    client: 'TEST',
    expiresAt: Date.now() + 3600_000,
  });
}

function body(bytes: Uint8Array, stallAfter = Infinity) {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (at >= stallAfter) return new Promise<void>(() => {});
      if (at >= bytes.length) return c.close();
      const next = Math.min(bytes.length, at + PIECE, stallAfter);
      c.enqueue(bytes.slice(at, next));
      at = next;
    },
  });
}

const rangeOf = (init?: RequestInit) => (/bytes=(\d+)-(\d+)/.exec(String((init?.headers as Record<string, string>).range)) ?? []).slice(1).map(Number);
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

describe('audio proxy', () => {
  it('streams a 200 reply to a range request once, without buffering it per chunk', async () => {
    seed();
    const ranges: number[][] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => (ranges.push(rangeOf(init)), new Response(body(file), { status: 200 }))));
    const res = await stream.proxyAudio(ID, 'opus', 'bytes=1000000-2500000', new AbortController().signal);
    expect(res.status).toBe(206);
    expect(same(new Uint8Array(await res.arrayBuffer()), file.subarray(1_000_000, 2_500_001))).toBe(true);
    expect(ranges.length).toBe(1);
  });

  it('reopens from where it stopped when googlevideo stalls mid-chunk', async () => {
    seed();
    const ranges: number[][] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: string, init?: RequestInit) => {
        const [a, b] = rangeOf(init);
        ranges.push([a, b]);
        return new Response(body(file.slice(a, b + 1), ranges.length === 1 ? 100_000 : Infinity), { status: 206 });
      }),
    );
    const res = await stream.proxyAudio(ID, 'opus', null, new AbortController().signal);
    expect(same(new Uint8Array(await res.arrayBuffer()), file)).toBe(true);
    expect(ranges[1][0]).toBe(100_000);
  });

  it('gives up after repeated stalls instead of hanging', async () => {
    seed();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body(new Uint8Array(0), 0), { status: 206 })));
    const res = await stream.proxyAudio(ID, 'opus', null, new AbortController().signal);
    await expect(res.arrayBuffer()).rejects.toThrow(/stalling/);
  });
});

describe('cached', () => {
  it('stops waiting for a call that never returns and lets the next caller retry', async () => {
    await expect(yt.cached('test:never', 60_000, () => new Promise<never>(() => {}), 50)).rejects.toThrow(/timed out/);
    await expect(yt.cached('test:never', 60_000, async () => 'ok', 50)).resolves.toBe('ok');
  });
});
