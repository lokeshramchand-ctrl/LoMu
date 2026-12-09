import { afterAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lomu-offline-full-'));
process.env.LOMU_AUDIO_CACHE_DIR = dir;
process.env.LOMU_AUDIO_CACHE_MB = '0.00002';
afterAll(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

vi.mock('@/server/stream', async (orig) => ({
  ...(await orig<typeof import('@/server/stream')>()),
  proxyAudio: async () => new Response('abcdef', { headers: { 'x-lomu-length': '6', 'content-type': 'audio/webm' } }),
}));

describe('a batch bigger than the cache', () => {
  it('drops older songs first, never its own, and stops instead of deleting what it just saved', async () => {
    const old = path.join(dir, 'oooooooooo0.opus');
    fs.writeFileSync(old, 'old-old');
    fs.utimesSync(old, new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000));
    const { download } = await import('@/server/audiocache');
    const ids = ['aaaaaaaaaa1', 'aaaaaaaaaa2', 'aaaaaaaaaa3', 'aaaaaaaaaa4', 'aaaaaaaaaa5', 'aaaaaaaaaa6'];
    expect(download(ids, 'opus')).toBe(6);
    await vi.waitFor(() => expect(download(ids, 'opus')).toBeGreaterThan(0), { timeout: 5000 });
    expect(fs.existsSync(old)).toBe(false);
    const kept = fs.readdirSync(dir).filter((f) => f.startsWith('aaaaaaaaaa') && !f.endsWith('.part'));
    expect(kept.length).toBeGreaterThanOrEqual(3);
  });
});
