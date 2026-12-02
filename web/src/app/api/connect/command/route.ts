import { readText } from '@/server/body';
import { requireUser } from '@/server/auth';
import { command } from '@/server/connect';
import { DEVICE_ID, match, object } from '@/server/input';
import { hubConnect } from '@/server/hub';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  try {
    const text = await readText(req, 1_000_000);
    const viaHub = await hubConnect('command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: text });
    if (viaHub) return new Response(await viaHub.text(), { status: viaHub.status, headers: { 'content-type': 'application/json' } });
    const b = object(JSON.parse(text), 'body');
    const r = command(user.id, match(b.from, 'from', DEVICE_ID), match(b.to, 'to', DEVICE_ID), object(b.cmd, 'cmd'));
    if (r === 'invalid') return Response.json({ error: 'unknown or oversized command' }, { status: 400 });
    if (r === 'offline') return Response.json({ error: 'that device is offline' }, { status: 404 });
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'bad request' }, { status: 400 });
  }
}
