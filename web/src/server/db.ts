import 'server-only';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

const dir = process.env.LOMU_DATA_DIR || path.join(os.homedir(), '.lomu');

type G = typeof globalThis & { __lomuDb?: DatabaseSync };
const g = globalThis as G;

function migrate(d: DatabaseSync) {
  const cols = (t: string) => (d.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
  if (!cols('users').includes('valid_from')) d.exec('ALTER TABLE users ADD COLUMN valid_from INTEGER NOT NULL DEFAULT 0');
  if (!cols('refresh').includes('uid')) d.exec('ALTER TABLE refresh ADD COLUMN uid INTEGER NOT NULL DEFAULT 1');
  const legacy = d.prepare('SELECT username, salt, hash, created FROM owner WHERE id = 1').get() as
    | { username: string; salt: string; hash: string; created: number }
    | undefined;
  if (legacy && !d.prepare('SELECT 1 FROM users LIMIT 1').get()) {
    d.prepare("INSERT INTO users (id, username, salt, hash, role, created) VALUES (1, ?, ?, ?, 'admin', ?)").run(legacy.username, legacy.salt, legacy.hash, legacy.created);
  }
  const docCols = cols('docs');
  if (!docCols.length) {
    d.exec(`
      -- One row per synced object, per user. seq is that user's position in the change log: a client that
      -- remembers the highest seq it saw asks only for rows above it.
      CREATE TABLE docs (
        uid INTEGER NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, value TEXT, updated INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL,
        PRIMARY KEY (uid, kind, key)
      );
    `);
  } else if (!docCols.includes('uid')) {
    d.exec(`
      BEGIN;
      CREATE TABLE docs_v2 (
        uid INTEGER NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, value TEXT, updated INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL,
        PRIMARY KEY (uid, kind, key)
      );
      INSERT INTO docs_v2 (uid, kind, key, value, updated, deleted, seq) SELECT 1, kind, key, value, updated, deleted, seq FROM docs;
      DROP TABLE docs;
      ALTER TABLE docs_v2 RENAME TO docs;
      COMMIT;
    `);
  }
  d.exec('CREATE INDEX IF NOT EXISTS docs_uid_seq ON docs (uid, seq); CREATE INDEX IF NOT EXISTS docs_uid_kind ON docs (uid, kind, updated);');
}

const backupDir = path.join(dir, 'backups');
const KEEP = 7;

let backingUp: Promise<void> | null = null;

export function backupNow(d: DatabaseSync = db()): Promise<void> {
  try {
    fs.mkdirSync(backupDir, { recursive: true });
  } catch {
  }
  const p: Promise<void> = (backingUp ?? Promise.resolve()).then(() => runBackup(d));
  backingUp = p;
  void p.finally(() => {
    if (backingUp === p) backingUp = null;
  });
  return p;
}

async function runBackup(d: DatabaseSync): Promise<void> {
  const file = path.join(backupDir, `lomu-${new Date().toISOString().slice(0, 10)}.db`);
  try {
    fs.mkdirSync(backupDir, { recursive: true });
    if (!fs.existsSync(file)) {
      const part = file + '.part';
      try {
        fs.rmSync(part, { force: true });
        await backup(d, part, { rate: 200 });
        fs.renameSync(part, file);
      } catch (e) {
        fs.rmSync(part, { force: true });
        throw e;
      }
    }
    const old = fs.readdirSync(backupDir).filter((f) => /^lomu-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().slice(0, -KEEP);
    for (const f of old) fs.rmSync(path.join(backupDir, f), { force: true });
  } catch (e) {
    console.error('[lomu] backup failed', e);
  }
}

export function lastBackup(): number | null {
  try {
    const t = fs.readdirSync(backupDir).filter((f) => f.endsWith('.db')).map((f) => fs.statSync(path.join(backupDir, f)).mtimeMs);
    return t.length ? Math.max(...t) : null;
  } catch {
    return null;
  }
}

export function db(): DatabaseSync {
  if (g.__lomuDb) return g.__lomuDb;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const d = new DatabaseSync(path.join(dir, 'lomu.db'));
  for (const [f, m] of [[dir, 0o700], [path.join(dir, 'lomu.db'), 0o600]] as const) fs.chmodSync(f, m);
  d.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    -- Legacy single-owner table, kept only so an old database can be migrated into users.
    CREATE TABLE IF NOT EXISTS owner (id INTEGER PRIMARY KEY CHECK (id = 1), username TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL);
    -- Accounts. The first one is the admin and can add the others.
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE, salt TEXT NOT NULL, hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user', disabled INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS refresh (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL, device TEXT, uid INTEGER NOT NULL DEFAULT 1);
    -- Last good answer for catalogue pages and recommendations, served when YouTube cannot be reached.
    CREATE TABLE IF NOT EXISTS cache (k TEXT PRIMARY KEY, v TEXT NOT NULL, at INTEGER NOT NULL);
  `);
  migrate(d);
  g.__lomuDb = d;
  void backupNow(d);
  setInterval(() => g.__lomuDb && void backupNow(g.__lomuDb), 6 * 3600_000).unref();
  return d;
}

export function getSetting(k: string): string | undefined {
  const row = db().prepare('SELECT v FROM settings WHERE k = ?').get(k) as { v: string } | undefined;
  return row?.v;
}
export function setSetting(k: string, v: string) {
  db().prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v);
}

export function closeDb() {
  g.__lomuDb?.close();
  g.__lomuDb = undefined;
}
