import { NextResponse, type NextRequest } from 'next/server';

// Behind a TLS-terminating proxy the app sees plain HTTP, so trust x-forwarded-proto. Next adds that header itself on direct hits, so private-network and localhost hosts (the LAN fallback) are exempt.
const LAN = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/;

// shortcut: user-agent checks only stop lazy scripts, a determined bot sets any UA it likes; add a CAPTCHA or proof-of-work if that becomes a real problem.
const SCRIPT_UA = /^$|curl|wget|python|scrapy|httpx|aiohttp|go-http-client|libwww|headless|phantom|postman/i;

export function proxy(req: NextRequest) {
  // A malformed percent-escape in a dynamic path makes the router itself answer 500; refuse it first.
  try {
    decodeURIComponent(req.nextUrl.pathname);
  } catch {
    return Response.json({ error: 'malformed url' }, { status: 400 });
  }
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim();
  // A cross-site page can't forge a state-changing call: browsers always send Origin on those. Native clients send none.
  const origin = req.headers.get('origin');
  if (origin && req.nextUrl.pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    let same = false;
    try {
      same = new URL(origin).host === req.headers.get('host');
    } catch {
    }
    if (!same) return Response.json({ error: 'cross-origin request refused' }, { status: 403 });
  }
  const publicHost = process.env.LOMU_REQUIRE_HTTPS === '1' && !LAN.test((req.headers.get('host') ?? '').replace(/:\d+$/, '')) && req.nextUrl.pathname !== '/api/health';
  if (publicHost && proto === 'http') {
    return NextResponse.redirect(`https://${req.headers.get('host')}${req.nextUrl.pathname}${req.nextUrl.search}`, 308);
  }
  if (publicHost && req.nextUrl.pathname.startsWith('/api/') && SCRIPT_UA.test(req.headers.get('user-agent') ?? '')) {
    return Response.json({ error: 'automated clients are not allowed' }, { status: 403 });
  }
  const res = NextResponse.next();
  if (proto === 'https') res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  return res;
}

export const config = { matcher: '/((?!_next/static|_next/image).*)' };
