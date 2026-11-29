import { health } from '@/server/health';

export const dynamic = 'force-dynamic';

export async function GET() {
  const h = health();
  return Response.json(
    {
      ok: h.ok,
      db: h.ok ? 'ok' : 'error',
      version: (process.env.SOURCE_COMMIT || process.env.LOMU_VERSION || 'dev').slice(0, 12),
      accounts: h.accounts,
      lastBackup: h.lastBackup,
      uptime: Math.round(process.uptime()),
    },
    { status: h.ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
