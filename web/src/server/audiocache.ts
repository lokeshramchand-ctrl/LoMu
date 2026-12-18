import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseRange, proxyAudio, type Codec } from './stream';

const dir = () => process.env.LOMU_AUDIO_CACHE_DIR || '';
export const audioCacheEnabled = () => !!dir();
const limitBytes = () => (Number(process.env.LOMU_AUDIO_CACHE_MB) || 2048) * 1024 * 1024;
const MIME: Record<Codec, string> = { opus: 'audio/webm', aac: 'audio/mp4' };

type G = typeof globalThis & { __lomuFilling?: Set<string>; __lomuLastStreams?: Map<string, string> };
const g = globalThis as G;
const filling: Set<string> = (g.__lomuFilling ??= new Set());
const lastStream: Map<string, string> = (g.__lomuLastStreams ??= new Map());

const file = (id: string, codec: Codec) => path.join(dir(), `${id}.${codec}`);

export function cachedFile(id: string, codec: Codec): string | null {
  if (!audioCacheEnabled() || !/^[\w-]{11}$/.test(id)) return null;
  const f = file(id, codec);
  try {
    if (!fs.statSync(f).isFile()) return null;
    const now = new Date();
    fs.utimesSync(f, now, now);
    return f;
  } catch {
    return null;
  }
}

export function serveFile(f: string, codec: Codec, rangeHeader: string | null): Response | null {
  let fd: number;
  try {
    fd = fs.openSync(f, 'r');
  } catch {
    return null;
  }
  const len = fs.fstatSync(fd).size;
  const range = parseRange(rangeHeader, len);
  if (rangeHeader && !range) {
    fs.closeSync(fd);
    return new Response(null, { status: 416, headers: { 'content-range': `bytes */${len}` } });
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? len - 1;
  const body = Readable.toWeb(fs.createReadStream('', { fd, start, end })) as ReadableStream<Uint8Array>;
  const headers = new Headers({
    'content-type': MIME[codec],
    'content-length': String(end - start + 1),
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600, no-transform',
    'x-lomu-client': 'disk',
    'x-lomu-length': String(len),
  });
  if (range) headers.set('content-range', `bytes ${start}-${end}/${len}`);
  return new Response(body, { status: range ? 206 : 200, headers });
}

export function maybeFill(id: string, codec: Codec, listener: string) {
  if (!/^[\w-]{11}$/.test(id)) return;
  if (!audioCacheEnabled()) return;
  lastStream.set(listener, id);
  const key = `${id}.${codec}`;
  if (filling.has(key) || cachedFile(id, codec)) return;
  setTimeout(() => {
    if (lastStream.get(listener) !== id || filling.has(key) || cachedFile(id, codec)) return;
    filling.add(key);
    fill(id, codec)
      .catch((e) => console.error('[audio-cache]', id, e instanceof Error ? e.message : e))
      .finally(() => filling.delete(key));
  }, 12_000);
}

const queue: { id: string; codec: Codec }[] = [];
let workers = 0;
let batchStart = 0;

export function download(ids: string[], codec: Codec): number {
  if (!audioCacheEnabled()) return 0;
  let n = 0;
  for (const id of ids.slice(0, 500)) {
    const key = `${id}.${codec}`;
    if (!/^[\w-]{11}$/.test(id) || filling.has(key) || cachedFile(id, codec)) continue;
    filling.add(key);
    queue.push({ id, codec });
    n++;
  }
  if (!workers) batchStart = Date.now();
  while (workers < 2 && workers < queue.length) {
    workers++;
    void drain();
  }
  return n;
}

async function drain() {
  for (let j = queue.shift(); j; j = queue.shift()) {
    await fill(j.id, j.codec)
      .catch((e) => console.error('[audio-cache]', j.id, e instanceof Error ? e.message : e))
      .finally(() => filling.delete(`${j.id}.${j.codec}`));
  }
  workers--;
}

export function savedCount(ids: string[], codec: Codec): number {
  return ids.filter((id) => /^[\w-]{11}$/.test(id) && fs.existsSync(file(id, codec))).length;
}

export const FILL_MS = 10 * 60_000;

async function fill(id: string, codec: Codec) {
  fs.mkdirSync(dir(), { recursive: true });
  const part = file(id, codec) + '.part';
  const signal = AbortSignal.timeout(FILL_MS);
  const res = await proxyAudio(id, codec, null, signal);
  if (!res.ok || !res.body) throw new Error(`upstream ${res.status}`);
  // A fallback client that lacks the wanted codec serves a lower-quality file; don't keep it for good.
  if (res.headers.get('content-type') !== MIME[codec]) {
    await res.body.cancel().catch(() => {});
    throw new Error(`only ${res.headers.get('content-type')} available, not caching`);
  }
  const total = Number(res.headers.get('x-lomu-length'));
  try {
    await pipeline(Readable.fromWeb(res.body as never), fs.createWriteStream(part), { signal });
    if (!total || fs.statSync(part).size !== total) throw new Error(signal.aborted ? 'download timed out' : 'incomplete download');
  } catch (e) {
    fs.rmSync(part, { force: true });
    throw e;
  }
  fs.renameSync(part, file(id, codec));
  if (evict()) {
    for (const j of queue.splice(0)) filling.delete(`${j.id}.${j.codec}`);
    console.error('[audio-cache] full, the rest of this batch was not downloaded');
  }
}

function evict(): boolean {
  try {
    const entries = fs.readdirSync(dir()).map((n) => {
      const p = path.join(dir(), n);
      const st = fs.statSync(p);
      return { p, n, size: st.size, at: st.mtimeMs };
    });
    for (const e of entries) if (e.n.endsWith('.part') && Date.now() - e.at > 3600_000) fs.rmSync(e.p, { force: true });
    const files = entries.filter((e) => !e.n.endsWith('.part')).sort((a, b) => a.at - b.at);
    let total = files.reduce((s, f) => s + f.size, 0);
    for (const f of files) {
      if (total <= limitBytes()) break;
      if (workers > 0 && f.at >= batchStart) return true;
      fs.rmSync(f.p, { force: true });
      total -= f.size;
    }
  } catch {
  }
  return false;
}
