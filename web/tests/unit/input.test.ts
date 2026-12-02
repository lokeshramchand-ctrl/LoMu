import { describe, expect, it } from 'vitest';
import { ID, VIDEO_ID, int, isBadInput, list, match, number, object, optionalInt, param, secret, text } from '@/server/input';

const bad = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return isBadInput(e);
  }
  return false;
};

describe('input validation', () => {
  it('text takes only strings of the right size without control characters', () => {
    expect(text('hello', 'q', 10)).toBe('hello');
    for (const v of [1, null, undefined, {}, ['a'], true]) expect(bad(() => text(v, 'q', 10))).toBe(true);
    expect(bad(() => text('x'.repeat(11), 'q', 10))).toBe(true);
    expect(bad(() => text('a', 'q', 10, 2))).toBe(true);
    expect(bad(() => text('a\u0000b', 'q', 10))).toBe(true);
    expect(bad(() => text('a\nb', 'q', 10))).toBe(true);
  });

  it('passwords keep any character but still need a string of sane length', () => {
    expect(secret('p\nw"\'<script>', 'p', 50)).toContain('<script>');
    expect(bad(() => secret(123, 'p', 50))).toBe(true);
    expect(bad(() => secret('x'.repeat(51), 'p', 50))).toBe(true);
  });

  it('ids allow only word characters and dashes', () => {
    for (const ok of ['dQw4w9WgXcQ', 'MPREb_abc-123', 'VLPL0123456789']) expect(match(ok, 'id', ID)).toBe(ok);
    for (const evil of ['', '../etc/passwd', 'a b', "x'; DROP TABLE users;--", '<script>alert(1)</script>', 'a%00b', 'id\n', 'x'.repeat(101), '$(reboot)', '`id`', 'a;b']) {
      expect(bad(() => match(evil, 'id', ID))).toBe(true);
    }
    expect(bad(() => match('short', 'id', VIDEO_ID))).toBe(true);
    expect(bad(() => match(['dQw4w9WgXcQ'], 'id', VIDEO_ID))).toBe(true);
  });

  it('numbers must be real whole numbers inside the range', () => {
    expect(int('5', 'n', 0, 10)).toBe(5);
    expect(int(-3, 'n', -10, 10)).toBe(-3);
    for (const v of ['abc', '', '1.5', 'Infinity', 'NaN', 11, -11, null, undefined, [], {}, '1e3']) expect(bad(() => int(v, 'n', -10, 10))).toBe(true);
    expect(number('215.4', 'd', 0, 1000)).toBeCloseTo(215.4);
    expect(bad(() => number('1e999', 'd', 0, 1000))).toBe(true);
    expect(optionalInt(new URLSearchParams(), 'tz', -840, 840)).toBeUndefined();
    expect(optionalInt(new URLSearchParams('tz=-330'), 'tz', -840, 840)).toBe(-330);
    expect(bad(() => optionalInt(new URLSearchParams('tz=abc'), 'tz', -840, 840))).toBe(true);
  });

  it('query parameters fall back only when absent', () => {
    expect(param(new URLSearchParams(), 'q', 10, 'dflt')).toBe('dflt');
    expect(param(new URLSearchParams('q=hi'), 'q', 10)).toBe('hi');
    expect(bad(() => param(new URLSearchParams('q=' + 'x'.repeat(11)), 'q', 10))).toBe(true);
    expect(bad(() => param(new URLSearchParams('q=a%00b'), 'q', 10))).toBe(true);
  });

  it('lists are capped and every item is checked', () => {
    expect(list('a1,b2,,c3', 'ids', 5, ID)).toEqual(['a1', 'b2', 'c3']);
    expect(list(undefined, 'ids', 5, ID)).toEqual([]);
    expect(list(['a1', 'b2'], 'ids', 5, ID)).toEqual(['a1', 'b2']);
    expect(bad(() => list('a,b,c,d,e,f', 'ids', 5, ID))).toBe(true);
    expect(bad(() => list('a1,../x', 'ids', 5, ID))).toBe(true);
    expect(bad(() => list({ length: 1 }, 'ids', 5, ID))).toBe(true);
    expect(bad(() => list([1, 2], 'ids', 5, ID))).toBe(true);
  });

  it('bodies must be plain objects', () => {
    expect(object({ a: 1 }, 'body')).toEqual({ a: 1 });
    for (const v of [null, undefined, 'x', 3, [], [1]]) expect(bad(() => object(v, 'body'))).toBe(true);
  });
});
