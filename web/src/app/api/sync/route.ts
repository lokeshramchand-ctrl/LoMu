import { readJson, TooLarge } from '@/server/body';
import { requireUser } from '@/server/auth';
import { optionalInt } from '@/server/input';
import { guard, limiter } from '@/server/ratelimit';
import { pull, push, currentSeq, type Doc } from '@/server/sync';

export const dynamic = 'force-dynamic';

// Pushes can carry several MB, so cap how often one account may send them.
const pushes = limiter(30, 60_000);

export async function GET(req: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  let since = 0;
  try {
    since = optionalInt(new URL(req.url).searchParams, 'since', -1, Number.MAX_SAFE_INTEGER) ?? 0;
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
  return Response.json(since < 0 ? { seq: currentSeq(user.id), docs: [] } : pull(user.id, since));
}

export async function POST(req: Request) {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const slow = guard(pushes, String(user.id), 'sync_push');
  if (slow) return slow;
  try {
    const { docs } = (await readJson(req, 10_000_000)) as { docs: Doc[] };
    if (!Array.isArray(docs)) throw new Error('docs must be an array');
    if (docs.length > 5000) throw new Error('at most 5000 documents per push');
    return Response.json(push(user.id, docs));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : 'bad request' }, { status: e instanceof TooLarge ? 413 : 400 });
  }
}
