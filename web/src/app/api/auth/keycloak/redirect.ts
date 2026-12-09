export const redirectUri = (req: Request) => {
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim() || new URL(req.url).protocol.replace(':', '');
  return `${proto}://${req.headers.get('host')}/api/auth/keycloak/callback`;
};

export const bounce = (to: string) => new Response(null, { status: 302, headers: { location: to } });
