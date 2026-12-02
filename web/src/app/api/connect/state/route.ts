import { readText } from '@/server/body';
import { requireUser } from '@/server/auth';
import { report } from '@/server/connect';
import { DEVICE_ID, match, object } from '@/server/input';
import { hubConnect } from '@/server/hub';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  try {
    const text = await readText(req, 200_000);
    const viaHub = await hubConnect('state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: text });
    if (viaHub) return new Response(await viaHub.text(), { status: viaHub.status, headers: { 'content-type': 'application/json' } });
    const b = object(JSON.parse(text), 'body');
    return report(user.id, match(b.id, 'id', DEVICE_ID), b.state == null ? null : (object(b.state, 'state') as never)) ? Response.json({ ok: true }) : Response.json({ error: 'not connected' }, { status: 409 });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'bad request' }, { status: 400 });
  }
}
