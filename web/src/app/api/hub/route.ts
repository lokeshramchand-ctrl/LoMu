import { readJson } from '@/server/body';
import { object, secret, text } from '@/server/input';
import { requireAdmin } from '@/server/auth';
import { connectHub, disconnectHub, hubStatus, setHubLan, startHub, syncNow } from '@/server/hub';

export const dynamic = 'force-dynamic';

export async function GET() {
  const denied = await requireAdmin();
  if (denied instanceof Response) return denied;
  startHub();
  return Response.json(hubStatus());
}

export async function POST(req: Request) {
  const denied = await requireAdmin();
  if (denied instanceof Response) return denied;
  if (!process.env.LOMU_LOCAL_TOKEN) return Response.json({ error: 'only available in the desktop app' }, { status: 404 });
  try {
    const b = object(await readJson(req), 'body');
    const lan = b.lan === undefined ? '' : text(b.lan, 'lan', 300);
    if (b.action === 'sync') syncNow();
    else if (b.action === 'lan') setHubLan(lan);
    else await connectHub(text(b.url, 'url', 300, 1), text(b.username, 'username', 64), secret(b.password, 'password', 1000), lan);
    return Response.json(hubStatus());
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'bad request' }, { status: 400 });
  }
}

export async function DELETE() {
  const denied = await requireAdmin();
  if (denied instanceof Response) return denied;
  disconnectHub();
  return Response.json(hubStatus());
}
