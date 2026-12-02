import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const LIMIT_KB = Number(process.env.JS_BUDGET_KB) || 360;
const dir = path.resolve(import.meta.dirname, '../.next/static/chunks');

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
const kb = walk(dir).reduce((n, f) => n + zlib.gzipSync(fs.readFileSync(f)).length, 0) / 1024;

console.log(`client JS: ${kb.toFixed(0)} KB gzipped (budget ${LIMIT_KB} KB)`);
if (kb > LIMIT_KB) {
  console.error('client JS exceeds the budget');
  process.exit(1);
}
