import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

describe('web token refresh', () => {
  it('sends one refresh when many calls hit a 401 together, and nobody is signed out', async () => {
    let expired = true;
    let refreshes = 0;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === '/api/auth/refresh') {
        refreshes++;
        await new Promise((r) => setTimeout(r, 20));
        const ok = refreshes === 1;
        if (ok) expired = false;
        return new Response('{}', { status: ok ? 200 : 401 });
      }
      return new Response('{}', { status: expired ? 401 : 200 });
    });
    const { api, onSignedOut } = await import('@/lib/http');
    const out = vi.fn();
    onSignedOut(out);
    const rs = await Promise.all([api('/api/a'), api('/api/b'), api('/api/c')]);
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(refreshes).toBe(1);
    expect(out).not.toHaveBeenCalled();
  });
  it('signs out when the refresh really fails', async () => {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }));
    const { api, onSignedOut } = await import('@/lib/http');
    const out = vi.fn();
    onSignedOut(out);
    expect((await api('/api/a')).status).toBe(401);
    expect(out).toHaveBeenCalledTimes(1);
  });
});
