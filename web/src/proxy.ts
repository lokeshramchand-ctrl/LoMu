import { NextResponse, type NextRequest } from 'next/server';

// Behind a TLS-terminating proxy the app sees plain HTTP, so trust x-forwarded-proto. Next adds that header itself on direct hits, so private-network and localhost hosts (the LAN fallback) are exempt.
const LAN = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

export function proxy(req: NextRequest) {
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim();
  if (process.env.LOMU_REQUIRE_HTTPS === '1' && proto === 'http' && !LAN.test((req.headers.get('host') ?? '').replace(/:\d+$/, '')) && req.nextUrl.pathname !== '/api/health') {
    return NextResponse.redirect(`https://${req.headers.get('host')}${req.nextUrl.pathname}${req.nextUrl.search}`, 308);
  }
  const res = NextResponse.next();
  if (proto === 'https') res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  return res;
}

export const config = { matcher: '/((?!_next/static|_next/image).*)' };
