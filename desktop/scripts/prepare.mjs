import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, '..');
const web = path.resolve(desktop, '..', 'web');
const root = path.join(desktop, 'build', 'server');
const out = path.join(root, 'app');

if (!process.argv.includes('--skip-build')) {
  console.log('> building the web app');
  const r = spawnSync('npm', ['run', 'build'], { cwd: web, stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const standalone = path.join(web, '.next', 'standalone');
if (!fs.existsSync(standalone)) {
  console.error('web/.next/standalone is missing: run without --skip-build');
  process.exit(1);
}

fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(standalone, out, { recursive: true, dereference: true });

function findEntry(dir, depth = 0) {
  if (fs.existsSync(path.join(dir, 'server.js'))) return dir;
  if (depth >= 2) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.next') {
      const f = findEntry(path.join(dir, e.name), depth + 1);
      if (f) return f;
    }
  }
  return null;
}
const entryDir = findEntry(out);
if (!entryDir) {
  console.error('no server.js in the standalone output');
  process.exit(1);
}
for (const junk of ['src', 'tests', 'scripts', 'test-results', 'Dockerfile', '.dockerignore', 'package-lock.json', 'next.config.ts', 'playwright.config.ts', 'playwright.prod.config.ts', 'vitest.config.ts', 'tsconfig.json', 'tsconfig.tsbuildinfo', 'next-env.d.ts']) {
  fs.rmSync(path.join(entryDir, junk), { recursive: true, force: true });
}
fs.cpSync(path.join(web, '.next', 'static'), path.join(entryDir, '.next', 'static'), { recursive: true });
if (fs.existsSync(path.join(web, 'public'))) fs.cpSync(path.join(web, 'public'), path.join(entryDir, 'public'), { recursive: true });

// Symlinks make the two Mac builds disagree on paths, so the universal merge refuses; store real copies.
function unlinkDir(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) {
      const real = fs.realpathSync(p);
      fs.rmSync(p, { force: true });
      fs.cpSync(real, p, { recursive: true });
    } else if (e.isDirectory()) unlinkDir(p);
  }
}
unlinkDir(entryDir);

if (process.platform === 'darwin') {
  // shortcut: sharp only serves next/image, which is unoptimized here, so the Mac bundle drops its per-CPU binary (the universal merge refuses it), upgrade: ship per-arch builds if next/image gets optimization
  fs.rmSync(path.join(entryDir, 'node_modules', '@img'), { recursive: true, force: true });
}

const arm = path.join(entryDir, 'node_modules', '@napi-rs', 'canvas-darwin-arm64');
if (process.platform === 'darwin' && fs.existsSync(arm)) {
  // The universal app runs on Intel too, so the Intel canvas binary must sit beside the Apple Silicon one.
  const ver = JSON.parse(fs.readFileSync(path.join(arm, 'package.json'), 'utf8')).version;
  const dest = path.join(path.dirname(arm), 'canvas-darwin-x64');
  if (!fs.existsSync(dest)) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lomu-canvas-'));
    const pk = spawnSync('npm', ['pack', `@napi-rs/canvas-darwin-x64@${ver}`, '--pack-destination', tmp], { cwd: tmp, encoding: 'utf8', shell: true });
    const tgz = fs.readdirSync(tmp).find((f) => f.endsWith('.tgz'));
    if (pk.status !== 0 || !tgz) {
      console.error('could not download the Intel canvas binary', pk.stderr);
      process.exit(1);
    }
    fs.mkdirSync(dest, { recursive: true });
    spawnSync('tar', ['-xzf', path.join(tmp, tgz), '-C', dest, '--strip-components=1'], { stdio: 'inherit' });
  }
  if (!fs.readdirSync(dest).some((f) => f.endsWith('.node'))) {
    console.error('the Intel canvas binary is missing from', dest);
    process.exit(1);
  }
}
fs.writeFileSync(path.join(root, 'entry.json'), JSON.stringify({ entry: path.relative(root, path.join(entryDir, 'server.js')).split(path.sep).join('/') }));

fs.mkdirSync(path.join(desktop, 'build'), { recursive: true });
fs.copyFileSync(path.join(web, 'public', 'icon-512.png'), path.join(desktop, 'build', 'icon.png'));
console.log('> local server ready in', path.relative(process.cwd(), root));
