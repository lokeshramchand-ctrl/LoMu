import 'server-only';

// Thrown for any request input that is the wrong type, shape or size. json() and the auth routes turn it into a 400.
export class BadInput extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadInput';
  }
}

export const isBadInput = (e: unknown): e is BadInput => e instanceof Error && e.name === 'BadInput';

const CONTROL = /[\u0000-\u001f\u007f]/;
export const ID = /^[\w-]{1,100}$/;
export const VIDEO_ID = /^[\w-]{11}$/;
export const DEVICE_ID = /^[\w-]{8,64}$/;

export function text(v: unknown, name: string, max: number, min = 0): string {
  if (typeof v !== 'string') throw new BadInput(`${name} must be a string`);
  if (v.length > max) throw new BadInput(`${name} is too long (${max} at most)`);
  if (v.length < min) throw new BadInput(`${name} is too short`);
  if (CONTROL.test(v)) throw new BadInput(`${name} has invalid characters`);
  return v;
}

// A query parameter: absent is allowed and gives the fallback, present must pass text().
export const param = (q: URLSearchParams, name: string, max: number, fallback = ''): string => (q.has(name) ? text(q.get(name), name, max) : fallback);

// Type and length only: passwords and tokens may contain any character.
export function secret(v: unknown, name: string, max: number): string {
  if (typeof v !== 'string') throw new BadInput(`${name} must be a string`);
  if (v.length > max) throw new BadInput(`${name} is too long (${max} at most)`);
  return v;
}

export function match(v: unknown, name: string, re: RegExp): string {
  if (typeof v !== 'string' || !re.test(v)) throw new BadInput(`${name} is not valid`);
  return v;
}

// Accepts a number or a numeric string, rejects anything that is not a whole number in range.
export function int(v: unknown, name: string, lo: number, hi: number): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < lo || n > hi) throw new BadInput(`${name} must be a whole number from ${lo} to ${hi}`);
  return n;
}

// Like int() but allows fractions (durations).
export function number(v: unknown, name: string, lo: number, hi: number): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < lo || n > hi) throw new BadInput(`${name} must be a number from ${lo} to ${hi}`);
  return n;
}

export const optionalInt = (q: URLSearchParams, name: string, lo: number, hi: number): number | undefined => (q.has(name) ? int(q.get(name), name, lo, hi) : undefined);

export function list(v: unknown, name: string, maxItems: number, item: RegExp): string[] {
  if (v === undefined || v === null || v === '') return [];
  const parts = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : null;
  if (!parts || parts.length > maxItems) throw new BadInput(`${name} must be a list of at most ${maxItems}`);
  return parts.filter((p) => p !== '').map((p) => match(p, name, item));
}

export function object(v: unknown, name: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new BadInput(`${name} must be an object`);
  return v as Record<string, unknown>;
}
