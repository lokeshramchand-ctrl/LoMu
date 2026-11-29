import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '../../src');

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? path.join(SRC, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const c of [base + '.ts', base + '.tsx', path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) if (fs.existsSync(c)) return c;
  return null;
}

const graph = new Map<string, string[]>();
for (const f of files(SRC)) {
  const text = fs.readFileSync(f, 'utf8');
  const deps = [...text.matchAll(/^\s*(?:import|export)\s(?!type\s)[^'"]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => resolve(f, m[1])).filter((x): x is string => !!x);
  graph.set(f, deps);
}

const rel = (f: string) => path.relative(SRC, f).split(path.sep).join('/');
const top = (f: string) => rel(f).split('/')[0];

describe('architecture', () => {
  it('sees the import graph', () => {
    expect([...graph.values()].flat().length).toBeGreaterThan(100);
  });

  it('has no import cycles', () => {
    const state = new Map<string, 1 | 2>();
    const stack: string[] = [];
    const cycles: string[] = [];
    const visit = (f: string) => {
      state.set(f, 1);
      stack.push(f);
      for (const d of graph.get(f) ?? []) {
        if (state.get(d) === 1) cycles.push([...stack.slice(stack.indexOf(d)), d].map(rel).join(' > '));
        else if (!state.has(d)) visit(d);
      }
      stack.pop();
      state.set(f, 2);
    };
    for (const f of graph.keys()) if (!state.has(f)) visit(f);
    expect(cycles).toEqual([]);
  });

  const forbidden: Record<string, string[]> = {
    lib: ['components', 'player', 'data', 'server'],
    player: ['components', 'server'],
    data: ['components', 'server'],
    components: ['server'],
    server: ['components', 'player', 'data'],
  };

  for (const [layer, banned] of Object.entries(forbidden)) {
    it(`${layer} does not depend on ${banned.join(', ')}`, () => {
      const bad: string[] = [];
      for (const [f, deps] of graph) if (top(f) === layer) for (const d of deps) if (banned.includes(top(d))) bad.push(`${rel(f)} -> ${rel(d)}`);
      expect(bad).toEqual([]);
    });
  }

  it('app routes reach the database only through server modules', () => {
    const bad = [...graph].filter(([f, deps]) => rel(f).startsWith('app/api/') && deps.some((d) => rel(d) === 'server/db.ts')).map(([f]) => rel(f));
    expect(bad).toEqual([]);
  });
});
