import { json } from '@/server/http';
import { ID, list, match } from '@/server/input';
import { nextUp } from '@/server/recs';

export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  return json(async (u) => nextUp(u.id, q.has('seed') && q.get('seed') ? match(q.get('seed'), 'seed', ID) : '', list(q.get('recent'), 'recent', 100, ID)));
}
