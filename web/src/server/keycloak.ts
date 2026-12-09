import 'server-only';
import crypto from 'node:crypto';

type Meta = { issuer: string; authorization_endpoint: string; token_endpoint: string };
export type Claims = { sub: string; iss: string; aud: string | string[]; exp: number; nonce?: string; preferred_username?: string; email?: string; name?: string };

const config = () => {
  const issuer = process.env.KEYCLOAK_ISSUER?.replace(/\/+$/, '');
  const clientId = process.env.KEYCLOAK_CLIENT_ID;
  return issuer && clientId ? { issuer, clientId, clientSecret: process.env.KEYCLOAK_CLIENT_SECRET } : null;
};

export const keycloakEnabled = () => !!config();
export const keycloakLabel = () => process.env.KEYCLOAK_LABEL?.slice(0, 40) || 'Keycloak';

let cached: { issuer: string; at: number; meta: Meta } | null = null;

async function discover(issuer: string): Promise<Meta> {
  if (cached && cached.issuer === issuer && Date.now() - cached.at < 10 * 60_000) return cached.meta;
  const r = await fetch(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('keycloak discovery failed');
  const meta = (await r.json()) as Meta;
  if (meta.issuer !== issuer || !meta.authorization_endpoint || !meta.token_endpoint) throw new Error('keycloak discovery mismatch');
  cached = { issuer, at: Date.now(), meta };
  return meta;
}

const rand = () => crypto.randomBytes(24).toString('base64url');

export type Pending = { state: string; verifier: string; nonce: string };

export async function startLogin(redirectUri: string): Promise<{ url: string; pending: Pending }> {
  const c = config();
  if (!c) throw new Error('keycloak is not configured');
  const meta = await discover(c.issuer);
  const pending = { state: rand(), verifier: crypto.randomBytes(48).toString('base64url'), nonce: rand() };
  const u = new URL(meta.authorization_endpoint);
  u.search = new URLSearchParams({
    client_id: c.clientId,
    response_type: 'code',
    scope: 'openid profile email',
    redirect_uri: redirectUri,
    state: pending.state,
    nonce: pending.nonce,
    code_challenge: crypto.createHash('sha256').update(pending.verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString();
  return { url: u.toString(), pending };
}

export function checkClaims(claims: Claims, want: { issuer: string; clientId: string; nonce: string }, now = Date.now() / 1000): Claims {
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== want.issuer) throw new Error('wrong issuer');
  if (!aud.includes(want.clientId)) throw new Error('wrong audience');
  if (typeof claims.exp !== 'number' || claims.exp < now) throw new Error('token expired');
  if (claims.nonce !== want.nonce) throw new Error('wrong nonce');
  if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('no subject');
  return claims;
}

export async function finishLogin(code: string, pending: Pending, redirectUri: string): Promise<Claims> {
  const c = config();
  if (!c) throw new Error('keycloak is not configured');
  const meta = await discover(c.issuer);
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: c.clientId, code_verifier: pending.verifier });
  if (c.clientSecret) body.set('client_secret', c.clientSecret);
  const r = await fetch(meta.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('keycloak rejected the code');
  const idToken = ((await r.json()) as { id_token?: string }).id_token;
  const payload = idToken?.split('.')[1];
  if (!payload) throw new Error('no id token');
  return checkClaims(JSON.parse(Buffer.from(payload, 'base64url').toString()), { issuer: c.issuer, clientId: c.clientId, nonce: pending.nonce });
}
