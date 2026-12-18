import 'server-only';
import { db } from './db';
import { currentSeq } from './sync';
import type { LikeDoc, PlayDoc } from './recs-core';

const PAGE = 5000;
export const MAX_PLAYS = 40_000;
const PARSED = new Set(['play', 'like', 'snooze']);

export type RecsState = {
  seq: number;
  version: number;
  plays: Map<string, PlayDoc>;
  likes: Map<string, LikeDoc>;
  blocked: Set<string>;
  snoozed: Map<string, number>;
  sorted?: { version: number; plays: PlayDoc[] };
};

type Row = { kind: string; key: string; value: string | null; deleted: number; seq: number };
type G = typeof globalThis & { __lomuRecsState?: Map<number, RecsState>; __lomuRecsLoading?: Map<number, Promise<RecsState>> };
const g = globalThis as G;
const states: Map<number, RecsState> = (g.__lomuRecsState ??= new Map());
const loading: Map<number, Promise<RecsState>> = (g.__lomuRecsLoading ??= new Map());

const breathe = () => new Promise<void>((r) => setImmediate(r));
const fresh = (): RecsState => ({ seq: 0, version: 0, plays: new Map(), likes: new Map(), blocked: new Set(), snoozed: new Map() });

export function recsState(uid: number): Promise<RecsState> {
  const running = loading.get(uid);
  if (running) return running;
  const p = catchUp(uid).finally(() => loading.delete(uid));
  loading.set(uid, p);
  return p;
}

export function forgetRecsState(uid?: number) {
  if (uid === undefined) states.clear();
  else states.delete(uid);
}

async function catchUp(uid: number): Promise<RecsState> {
  let s = states.get(uid);
  if (!s || currentSeq(uid) < s.seq) s = fresh();
  const q = db().prepare(
    `SELECT kind, key, CASE WHEN kind IN ('play', 'like', 'snooze') THEN value END AS value, deleted, seq FROM docs WHERE uid = ? AND seq > ? ORDER BY seq LIMIT ${PAGE}`,
  );
  for (;;) {
    const rows = q.all(uid, s.seq) as Row[];
    for (const r of rows) apply(s, r);
    if (s.plays.size > MAX_PLAYS * 1.25) prune(s);
    if (rows.length < PAGE) break;
    await breathe();
  }
  states.set(uid, s);
  return s;
}

function apply(s: RecsState, r: Row) {
  s.seq = r.seq;
  if (!PARSED.has(r.kind) && r.kind !== 'block') return;
  s.version++;
  let v: unknown = null;
  if (!r.deleted && r.value) {
    try {
      v = JSON.parse(r.value);
    } catch {
      v = null;
    }
  }
  if (r.kind === 'block') {
    if (r.deleted) s.blocked.delete(r.key);
    else s.blocked.add(r.key);
  } else if (r.kind === 'play') {
    if (v && typeof (v as PlayDoc).track?.id === 'string') s.plays.set(r.key, v as PlayDoc);
    else s.plays.delete(r.key);
  } else if (r.kind === 'like') {
    if (v && typeof (v as LikeDoc).track?.id === 'string') s.likes.set(r.key, v as LikeDoc);
    else s.likes.delete(r.key);
  } else {
    const until = Number((v as { until?: unknown } | null)?.until);
    if (Number.isFinite(until) && until > 0) s.snoozed.set(r.key, until);
    else s.snoozed.delete(r.key);
  }
}

function prune(s: RecsState) {
  const keep = [...s.plays].sort((a, b) => b[1].at - a[1].at).slice(0, MAX_PLAYS);
  s.plays = new Map(keep);
}

export function playsOf(s: RecsState): PlayDoc[] {
  if (s.sorted?.version !== s.version) s.sorted = { version: s.version, plays: [...s.plays.values()].sort((a, b) => b.at - a.at).slice(0, MAX_PLAYS) };
  return s.sorted.plays;
}

export const likesOf = (s: RecsState): LikeDoc[] => [...s.likes.values()];

export function snoozedNow(s: RecsState, now = Date.now()): Set<string> {
  const out = new Set<string>();
  for (const [id, until] of s.snoozed) if (until > now) out.add(id);
  return out;
}
