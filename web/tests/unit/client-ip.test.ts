import { afterEach, describe, expect, it } from 'vitest';

const req = (host: string, xff?: string) => new Request('http://x/', { headers: { host, ...(xff ? { 'x-forwarded-for': xff } : {}) } });

afterEach(() => {
  delete process.env.LOMU_REQUIRE_HTTPS;
  delete process.env.LOMU_PROXY_HOPS;
});

describe('clientIp', () => {
  it('takes the address the trusted proxy appended', async () => {
    const { clientIp } = await import('@/server/ratelimit');
    process.env.LOMU_REQUIRE_HTTPS = '1';
    expect(clientIp(req('lomu.example.com', '9.9.9.9'))).toBe('9.9.9.9');
    expect(clientIp(req('lomu.example.com', '1.1.1.1, 9.9.9.9'))).toBe('9.9.9.9');
  });
  it('ignores a forged forwarded-for on a direct home-network hit of a public deployment', async () => {
    const { clientIp } = await import('@/server/ratelimit');
    process.env.LOMU_REQUIRE_HTTPS = '1';
    expect(clientIp(req('192.168.1.17:4100', '6.6.6.6'))).toBe('lan');
    expect(clientIp(req('192.168.1.17:4100', '7.7.7.7'))).toBe('lan');
  });
  it('keeps the old behaviour when the server is not marked public', async () => {
    const { clientIp } = await import('@/server/ratelimit');
    expect(clientIp(req('192.168.1.17:4100', '6.6.6.6'))).toBe('6.6.6.6');
  });
});
