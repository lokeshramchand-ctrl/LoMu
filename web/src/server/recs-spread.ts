import type { Shelf, Track } from '@/lib/types';

export type SpreadRule = { perWindow: number; window: number; gap: number };
export const STRICT: SpreadRule = { perWindow: 2, window: 20, gap: 1 };
export const RELAXED: SpreadRule = { perWindow: 3, window: 20, gap: 2 };
export const SPREAD_MIN = 15;

const lead = (t: Track) => t.artists[0]?.name.toLowerCase() ?? '';

export function fits(out: Track[], t: Track, rule: SpreadRule = STRICT): boolean {
  const a = lead(t);
  if (!a) return true;
  let n = 0;
  for (let i = Math.max(0, out.length - rule.window + 1); i < out.length; i++) {
    if (lead(out[i]) !== a) continue;
    if (i >= out.length - rule.gap) return false;
    n++;
  }
  return n < rule.perWindow;
}

export function spread<T extends Track>(list: T[], min = SPREAD_MIN): T[] {
  const left = [...list];
  const out: T[] = [];
  const pass = (rule: SpreadRule) => {
    for (;;) {
      const i = left.findIndex((t) => fits(out, t, rule));
      if (i < 0) return;
      out.push(left.splice(i, 1)[0]);
    }
  };
  pass(STRICT);
  if (out.length < min) pass(RELAXED);
  return out;
}

export function rerank(shelves: Shelf[], aff: { skipped: Set<string>; blocked: Set<string> }, liked: Set<string>, snoozed: Set<string>): Shelf[] {
  const hidden = (t: Track) => aff.skipped.has(t.id) || snoozed.has(t.id) || t.artists.some((a) => aff.blocked.has(a.name.toLowerCase()));
  const out: Shelf[] = [];
  for (const s of shelves) {
    const items = s.items.filter((i) => i.kind !== 'song' || !hidden(i));
    const songs = items.filter((i): i is Track => i.kind === 'song');
    if (songs.length !== items.length || songs.every((t) => t.via === 'repeat')) {
      if (items.length) out.push({ ...s, items });
      continue;
    }
    const ranked = songs.map((t, i) => ({ t, k: (1 - (0.5 * i) / songs.length) * (liked.has(t.id) ? 1.5 : 1) })).sort((a, b) => b.k - a.k);
    const kept = spread(ranked.map((x) => x.t));
    if (kept.length) out.push({ ...s, items: kept });
  }
  return out;
}
