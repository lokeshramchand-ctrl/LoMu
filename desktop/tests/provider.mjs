import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { ReleaseProvider } = createRequire(import.meta.url)('../release-provider.js');

const release = (assets) => JSON.stringify({ tag_name: 'v1.0.150', published_at: '2026-12-17T10:00:00Z', assets });
const exe = { name: 'LoMu-Setup-1.0.150.exe', size: 123, digest: 'sha256:abc123', browser_download_url: 'https://github.com/o/r/releases/download/v1.0.150/LoMu-Setup-1.0.150.exe' };
const dmg = { name: 'LoMu-1.0.150-universal.dmg', size: 456, digest: 'sha256:def456', browser_download_url: 'https://github.com/o/r/releases/download/v1.0.150/LoMu-1.0.150-universal.dmg' };
const apk = { name: 'LoMu.apk', size: 789, digest: 'sha256:fff', browser_download_url: 'https://github.com/o/r/releases/download/v1.0.150/LoMu.apk' };

const provider = (assets) => {
  const p = new ReleaseProvider({}, {}, { isUseMultipleRangeRequest: false, platform: process.platform, executor: null });
  p.httpRequest = async () => release(assets);
  return p;
};

const win = process.platform === 'win32';
const mine = win ? exe : dmg;

const info = await provider([apk, exe, dmg]).getLatestVersion();
assert.equal(info.version, '1.0.150');
assert.equal(info.files[0].url, mine.browser_download_url);
assert.equal(info.files[0].sha2, mine.digest.slice(7));
assert.equal(info.files[0].size, mine.size);

const [file] = provider([exe, dmg]).resolveFiles(info);
assert.equal(file.url.href, mine.browser_download_url);
assert.equal(file.info.sha2, mine.digest.slice(7));

await assert.rejects(provider([apk]).getLatestVersion(), /no \.(exe|dmg) installer/);

await assert.rejects(provider([{ ...mine, digest: undefined }]).getLatestVersion(), /no checksum/);

console.log('release provider ok');
