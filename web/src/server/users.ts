import 'server-only';
import crypto from 'node:crypto';
import { db } from './db';

export type User = { id: number; username: string; role: 'admin' | 'user' };
export type UserRow = { id: number; username: string; salt: string; hash: string; role: string; disabled: number; created: number; valid_from?: number };

export const maxUsers = () => Math.max(1, Math.min(50, Number(process.env.LOMU_MAX_USERS) || 4));

export const hasOwner = () => !!db().prepare('SELECT 1 FROM users LIMIT 1').get();
export const userCount = () => (db().prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;

export const toUser = (r: { id: number; username: string; role: string }): User => ({ id: r.id, username: r.username, role: r.role === 'admin' ? 'admin' : 'user' });

// OWASP scrypt minimum (N=2^17, r=8, p=1). Hashes are stored as "s1$<hex>"; rows without the prefix are the old default-cost format and get upgraded on next login.
const SCRYPT = { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const LEGACY = { N: 16384, r: 8, p: 1 };
const scryptAsync = (password: string, salt: string, opts: crypto.ScryptOptions = SCRYPT) =>
  new Promise<Buffer>((resolve, reject) => crypto.scrypt(password, salt, 64, opts, (e, k) => (e ? reject(e) : resolve(k))));

function hashPassword(password: string) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: 's1$' + crypto.scryptSync(password, salt, 64, SCRYPT).toString('hex') };
}

function checkNewCredentials(username: string, password: string, strictName: boolean) {
  const name = username.trim();
  if (name.length < 2) throw new Error('username too short');
  if (name.length > 32) throw new Error('username too long (32 at most)');
  if (strictName && !/^[A-Za-z0-9._-]+$/.test(name)) throw new Error('username may only use letters, digits, dot, dash and underscore');
  if (password.length < 8) throw new Error('password must be at least 8 characters');
  if (password.length > 200) throw new Error('password too long');
  return name;
}

export function createOwner(username: string, password: string): User {
  if (hasOwner()) throw new Error('already set up');
  const name = checkNewCredentials(username, password, true);
  const { salt, hash } = hashPassword(password);
  const r = db().prepare("INSERT INTO users (username, salt, hash, role, created) VALUES (?, ?, ?, 'admin', ?)").run(name, salt, hash, Date.now());
  return { id: Number(r.lastInsertRowid), username: name, role: 'admin' };
}

export function createUser(username: string, password: string, role: 'admin' | 'user' = 'user'): User {
  const name = checkNewCredentials(username, password, true);
  if (userCount() >= maxUsers()) throw new Error(`this server is limited to ${maxUsers()} accounts`);
  if (db().prepare('SELECT 1 FROM users WHERE username = ?').get(name)) throw new Error('that username is taken');
  const { salt, hash } = hashPassword(password);
  const r = db().prepare('INSERT INTO users (username, salt, hash, role, created) VALUES (?, ?, ?, ?, ?)').run(name, salt, hash, role, Date.now());
  return { id: Number(r.lastInsertRowid), username: name, role };
}

export function oidcUser(sub: string, wanted: string): User {
  const d = db();
  const row = d.prepare('SELECT id, username, role, disabled FROM users WHERE oidc_sub = ?').get(sub) as UserRow | undefined;
  if (row) {
    if (row.disabled) throw new Error('this account is disabled');
    return toUser(row);
  }
  if (!hasOwner()) throw new Error('create the first account on this server before using single sign-on');
  if (userCount() >= maxUsers()) throw new Error(`this server is limited to ${maxUsers()} accounts`);
  const base = wanted.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 28);
  const root = base.length >= 2 ? base : 'user';
  let name = root;
  for (let n = 2; d.prepare('SELECT 1 FROM users WHERE username = ?').get(name); n++) name = `${root}${n}`;
  const { salt, hash } = hashPassword(crypto.randomBytes(32).toString('hex'));
  const r = d.prepare("INSERT INTO users (username, salt, hash, role, created, oidc_sub) VALUES (?, ?, ?, 'user', ?, ?)").run(name, salt, hash, Date.now(), sub);
  return { id: Number(r.lastInsertRowid), username: name, role: 'user' };
}

export function listUsers(): (User & { disabled: boolean; created: number; devices: number })[] {
  const rows = db().prepare('SELECT id, username, role, disabled, created FROM users ORDER BY id').all() as UserRow[];
  return rows.map((r) => ({
    ...toUser(r),
    disabled: !!r.disabled,
    created: r.created,
    devices: (db().prepare('SELECT COUNT(*) AS n FROM refresh WHERE uid = ? AND expires > ?').get(r.id, Date.now()) as { n: number }).n,
  }));
}

export function getUser(id: number): User | null {
  const r = db().prepare('SELECT id, username, role, disabled FROM users WHERE id = ?').get(id) as UserRow | undefined;
  return r && !r.disabled ? toUser(r) : null;
}

function adminCount() {
  return (db().prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").get() as { n: number }).n;
}

export function setPassword(id: number, password: string) {
  checkNewCredentials('xx', password, false);
  const { salt, hash } = hashPassword(password);
  db().prepare('UPDATE users SET salt = ?, hash = ? WHERE id = ?').run(salt, hash, id);
  revokeUser(id);
}

export function setDisabled(id: number, disabled: boolean) {
  const u = db().prepare('SELECT role FROM users WHERE id = ?').get(id) as { role: string } | undefined;
  if (!u) throw new Error('no such user');
  if (disabled && u.role === 'admin' && adminCount() <= 1) throw new Error('cannot disable the only admin');
  db().prepare('UPDATE users SET disabled = ? WHERE id = ?').run(disabled ? 1 : 0, id);
  if (disabled) revokeUser(id);
}

export function deleteUser(id: number) {
  const d = db();
  const u = d.prepare('SELECT role FROM users WHERE id = ?').get(id) as { role: string } | undefined;
  if (!u) throw new Error('no such user');
  if (u.role === 'admin' && adminCount() <= 1) throw new Error('cannot delete the only admin');
  d.exec('BEGIN');
  try {
    d.prepare('DELETE FROM docs WHERE uid = ?').run(id);
    d.prepare('DELETE FROM refresh WHERE uid = ?').run(id);
    d.prepare('DELETE FROM cache WHERE k LIKE ?').run(`%:u${id}:%`);
    d.prepare('DELETE FROM users WHERE id = ?').run(id);
    d.exec('COMMIT');
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

const DUMMY_SALT = 'x'.repeat(32);

export async function checkPassword(username: string, password: string): Promise<User | null> {
  if (password.length > 1000) return null;
  const row = db().prepare('SELECT id, username, salt, hash, role, disabled FROM users WHERE username = ?').get(username.trim()) as UserRow | undefined;
  if (!row) {
    await scryptAsync(password, DUMMY_SALT);
    return null;
  }
  const current = row.hash.startsWith('s1$');
  const h = await scryptAsync(password, row.salt, current ? SCRYPT : LEGACY);
  const ok = crypto.timingSafeEqual(h, Buffer.from(current ? row.hash.slice(3) : row.hash, 'hex'));
  if (!ok || row.disabled) return null;
  if (!current) {
    const up = hashPassword(password);
    db().prepare('UPDATE users SET salt = ?, hash = ? WHERE id = ?').run(up.salt, up.hash, row.id);
  }
  return toUser(row);
}

// Also kills access tokens issued before now (checked against iat in currentUser), not just the refresh tokens.
// shortcut: iat is whole seconds and the check is inclusive (the password route issues fresh tokens in the same second), so a token minted in the same second as the revoke survives; use ms timestamps if that matters.
export function revokeUser(uid: number) {
  db().prepare('UPDATE users SET valid_from = ? WHERE id = ?').run(Math.floor(Date.now() / 1000), uid);
  db().prepare('DELETE FROM refresh WHERE uid = ?').run(uid);
}
