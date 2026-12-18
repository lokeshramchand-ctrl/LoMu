// What each account has already been shown. A song that keeps appearing in its mixes and is never played fades out,
// so the mixes do not serve the same ignored songs every day (impression discounting, Lee et al., KDD 2014). The score
// is divided by 1 + n/3 after n ignored days. Playing the song, from anywhere, clears its count, and a song not shown
// for three weeks starts over.

const DAY = 86_400_000;

// Per song: [days shown since last engaged, first of those days, last day shown], as local day numbers.
export type Exposure = Record<string, [number, number, number]>;

export type ExposureTuning = { halfAt: number; forgetDays: number; keep: number; visible: number };

// halfAt: ignored days that halve a song's score. visible: how far into a shelf counts as shown.
export const EXPOSURE: ExposureTuning = { halfAt: 3, forgetDays: 21, keep: 4000, visible: 15 };

export const dayNumber = (at: number, tz?: number) => Math.floor((at - (tz ?? new Date(at).getTimezoneOffset()) * 60_000) / DAY);

export function exposureDiscount(mem: Exposure, id: string, today: number, lastPlayed?: number, tune: ExposureTuning = EXPOSURE, tz?: number): number {
  const e = mem[id];
  if (!e || today - e[2] > tune.forgetDays) return 1;
  if (lastPlayed !== undefined && dayNumber(lastPlayed, tz) >= e[1]) return 1;
  return 1 / (1 + e[0] / tune.halfAt);
}

// Records today's showing of each song. Returns the same object when nothing changed, so callers can skip the write.
export function noteShown(mem: Exposure, ids: Iterable<string>, today: number, playedAt: (id: string) => number | undefined, tune: ExposureTuning = EXPOSURE, tz?: number): Exposure {
  const out: Exposure = {};
  let changed = false;
  for (const [id, e] of Object.entries(mem)) {
    if (today - e[2] <= tune.forgetDays) out[id] = e;
    else changed = true;
  }
  for (const id of new Set(ids)) {
    const e = out[id];
    const played = playedAt(id);
    const engaged = !!e && played !== undefined && dayNumber(played, tz) >= e[1];
    if (!e || engaged) {
      if (e && e[0] === 1 && e[1] === today && e[2] === today) continue;
      out[id] = [1, today, today];
      changed = true;
    } else if (e[2] !== today) {
      out[id] = [e[0] + 1, e[1], today];
      changed = true;
    }
  }
  const entries = Object.entries(out);
  if (entries.length > tune.keep) return Object.fromEntries(entries.sort((a, b) => b[1][2] - a[1][2]).slice(0, tune.keep));
  return changed ? out : mem;
}

const entry = (e: unknown): e is [number, number, number] => Array.isArray(e) && e.length === 3 && e.every((x) => typeof x === 'number' && Number.isFinite(x));

export function mergeExposure(a: unknown, b: unknown, tune: ExposureTuning = EXPOSURE): Exposure {
  const out: Exposure = {};
  for (const side of [a, b]) {
    if (!side || typeof side !== 'object' || Array.isArray(side)) continue;
    for (const [id, e] of Object.entries(side)) {
      if (!entry(e)) continue;
      const cur = out[id];
      if (!cur || e[2] > cur[2] || (e[2] === cur[2] && e[0] > cur[0])) out[id] = e;
    }
  }
  const entries = Object.entries(out);
  return entries.length > tune.keep ? Object.fromEntries(entries.sort((x, y) => y[1][2] - x[1][2]).slice(0, tune.keep)) : out;
}

export function exposureSummary(mem: Exposure, today: number, tune: ExposureTuning = EXPOSURE) {
  const live = Object.values(mem).filter((e) => today - e[2] <= tune.forgetDays);
  return { tracked: live.length, fading: live.filter((e) => e[0] >= tune.halfAt).length };
}
