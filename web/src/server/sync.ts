import 'server-only';
import { EventEmitter } from 'node:events';
import { db } from './db';
import { mergeExposure } from './recs-exposure';

export type Doc = { kind: string; key: string; value: unknown | null; updated: number; deleted?: boolean };
export type Row = { kind: string; key: string; value: unknown | null; updated: number; deleted: boolean; seq: number };

const KINDS = new Set(['like', 'playlist', 'saved', 'play', 'search', 'queue', 'block', 'snooze', 'rec_profile']);
const CONTROL = /[\u0000-\u001f\u007f]/;
const MAX_SKEW_MS = 5 * 60_000;
const MAX_DOCS = () => Number(process.env.LOMU_MAX_DOCS) || 300_000;

type G = typeof globalThis & { __lomuBus?: EventEmitter };
const bus: EventEmitter = ((globalThis as G).__lomuBus ??= new EventEmitter());
bus.setMaxListeners(200);
export const onChange = (uid: number, fn: (seq: number) => void) => {
  const h = (u: number, seq: number) => {
    if (u === uid) fn(seq);
  };
  bus.on('seq', h);
  return () => bus.off('seq', h);
};

export function currentSeq(uid: number): number {
  const r = db().prepare('SELECT COALESCE(MAX(seq), 0) AS s FROM docs WHERE uid = ?').get(uid) as { s: number };
  return r.s;
}

export function pull(uid: number, since: number, limit = 2000): { seq: number; docs: Row[] } {
  const rows = db()
    .prepare('SELECT kind, key, value, updated, deleted, seq FROM docs WHERE uid = ? AND seq > ? ORDER BY seq LIMIT ?')
    .all(uid, since, limit) as { kind: string; key: string; value: string | null; updated: number; deleted: number; seq: number }[];
  const docs = rows.map((r) => ({ ...r, deleted: !!r.deleted, value: r.value ? JSON.parse(r.value) : null }));
  return { seq: docs.length ? docs[docs.length - 1].seq : since, docs };
}

function write(uid: number, docs: Doc[], remote: boolean): { before: number; seq: number; applied: number } {
  const d = db();
  let before = 0;
  let seq = 0;
  let applied = 0;
  const get = d.prepare('SELECT updated, value, deleted FROM docs WHERE uid = ? AND kind = ? AND key = ?');
  const put = d.prepare(
    `INSERT INTO docs (uid, kind, key, value, updated, deleted, seq) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(uid, kind, key) DO UPDATE SET value = excluded.value, updated = excluded.updated, deleted = excluded.deleted, seq = excluded.seq`,
  );
  let room = Infinity;
  d.exec('BEGIN IMMEDIATE');
  try {
    before = seq = currentSeq(uid);
    room = MAX_DOCS() - (d.prepare('SELECT COUNT(*) AS n FROM docs WHERE uid = ?').get(uid) as { n: number }).n;
    for (let doc of docs.slice(0, 5000)) {
      if (typeof doc !== 'object' || doc === null || !KINDS.has(doc.kind) || typeof doc.key !== 'string' || !doc.key || doc.key.length > 200 || CONTROL.test(doc.key)) continue;
      // Every value is a JSON object (search history may also be a plain string); an array or other primitive is never valid.
      if (doc.value != null && (Array.isArray(doc.value) || (typeof doc.value !== 'object' && !(doc.kind === 'search' && typeof doc.value === 'string')))) continue;
      let updated = Math.min(remote ? Number(doc.updated) || 0 : Number(doc.updated) || Date.now(), Date.now() + MAX_SKEW_MS);
      const cur = get.get(uid, doc.kind, doc.key) as { updated: number; value: string | null; deleted: number } | undefined;
      const merge = !!cur?.value && !cur.deleted && !doc.deleted && doc.value != null && doc.kind === 'rec_profile' && doc.key === 'exposure';
      if (merge) {
        doc = { ...doc, value: mergeExposure(JSON.parse(cur!.value!), doc.value) };
        updated = Math.max(cur!.updated, updated);
      } else if (cur && (remote ? cur.updated >= updated : cur.updated > updated)) continue;
      const json = doc.deleted || doc.value == null ? null : JSON.stringify(doc.value);
      if (json && json.length > 200_000) continue;
      const del = doc.deleted || json === null ? 1 : 0;
      // A play is recorded once, by the device that heard it. A client re-sending one it downloaded (the Android app
      // does, under the same key and time) must not replace the copy that says where the play came from.
      if (cur && doc.kind === 'play' && !cur.deleted && !del && cur.updated === updated) continue;
      if (cur && cur.updated === updated && cur.value === json && cur.deleted === del) continue;
      if (!cur) {
        if (room <= 0) continue;
        room--;
      }
      put.run(uid, doc.kind, doc.key, json, updated, del, ++seq);
      applied++;
    }
    d.exec('COMMIT');
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
  if (applied) bus.emit('seq', uid, seq);
  return { before, seq, applied };
}

export function push(uid: number, docs: Doc[]): { before: number; seq: number; applied: number } {
  return write(uid, docs, false);
}

export function applyRemote(uid: number, rows: Doc[]): { before: number; after: number; applied: number } {
  const { before, seq, applied } = write(uid, rows, true);
  return { before, after: seq, applied };
}

export function one(uid: number, kind: string, key: string): unknown {
  const r = db().prepare('SELECT value FROM docs WHERE uid = ? AND kind = ? AND key = ? AND deleted = 0').get(uid, kind, key) as { value: string | null } | undefined;
  return r?.value ? JSON.parse(r.value) : undefined;
}

export function all(uid: number, kind: string, limit = 5000): { key: string; value: any; updated: number }[] {
  return (db()
    .prepare('SELECT key, value, updated FROM docs WHERE uid = ? AND kind = ? AND deleted = 0 ORDER BY updated DESC LIMIT ?')
    .all(uid, kind, limit) as { key: string; value: string; updated: number }[]).map((r) => ({ ...r, value: JSON.parse(r.value) }));
}
