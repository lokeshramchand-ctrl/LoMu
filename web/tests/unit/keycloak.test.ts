import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let kc: typeof import('@/server/keycloak');
let users: typeof import('@/server/users');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lomu-kc-test-'));

beforeAll(async () => {
  process.env.LOMU_DATA_DIR = dir;
  delete process.env.LOMU_MAX_USERS;
  kc = await import('@/server/keycloak');
  users = await import('@/server/users');
});
afterAll(async () => {
  (await import('@/server/db')).closeDb();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

const want = { issuer: 'https://kc.example/realms/home', clientId: 'lomu', nonce: 'n1' };
const ok = { sub: 'abc', iss: want.issuer, aud: 'lomu', exp: 2000, nonce: 'n1' };

describe('id token claims', () => {
  it('accepts a good token, including an audience list', () => {
    expect(kc.checkClaims(ok, want, 1000).sub).toBe('abc');
    expect(kc.checkClaims({ ...ok, aud: ['other', 'lomu'] }, want, 1000).sub).toBe('abc');
  });
  it.each([
    ['issuer', { iss: 'https://evil.example/realms/home' }],
    ['audience', { aud: 'someone-else' }],
    ['expiry', { exp: 999 }],
    ['nonce', { nonce: 'replayed' }],
    ['subject', { sub: '' }],
  ])('rejects a wrong %s', (_n, patch) => {
    expect(() => kc.checkClaims({ ...ok, ...patch }, want, 1000)).toThrow();
  });
});

describe('single sign-on accounts', () => {
  it('refuses to sign in before the owner exists', () => {
    expect(() => users.oidcUser('s0', 'alice')).toThrow(/first account/);
  });
  it('creates a guest once, reuses it on every later login, and keeps names unique', () => {
    users.createOwner('alice', 'a decent password');
    const a = users.oidcUser('s1', 'alice');
    expect(a).toMatchObject({ role: 'user', username: 'alice2' });
    expect(users.oidcUser('s1', 'something else').id).toBe(a.id);
    expect(users.oidcUser('s2', '!!').username).toBe('user');
  });
  it('cannot be used to take over an existing local account or exceed the seat limit', () => {
    expect(users.listUsers().find((u) => u.username === 'alice')?.role).toBe('admin');
    users.oidcUser('s3', 'x1');
    expect(() => users.oidcUser('s4', 'x2')).toThrow(/limited/);
  });
  it('blocks a disabled account', () => {
    const id = users.oidcUser('s1', 'alice').id;
    users.setDisabled(id, true);
    expect(() => users.oidcUser('s1', 'alice')).toThrow(/disabled/);
  });
});
