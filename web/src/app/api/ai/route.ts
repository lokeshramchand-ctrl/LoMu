import { json } from '@/server/http';
import { readJson } from '@/server/body';
import { aiConfigured, explain, ping } from '@/server/ai';
import { aiStatus, buildAiMixNow } from '@/server/ai-recs';
import { userAffinity } from '@/server/recs';
import { requireUser } from '@/server/auth';
import { guard, limiter } from '@/server/ratelimit';

// Each manual action calls the configured LLM.
const calls = limiter(6, 3600_000);

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export const GET = () => json(async (u) => aiStatus(u.id));

export const POST = async (req: Request) => {
  const me = await requireUser();
  if (me instanceof Response) return me;
  const slow = guard(calls, String(me.id), 'ai');
  if (slow) return slow;
  return json(async (u) => {
    const b = (await readJson(req)) as { action?: string };
    if (!aiConfigured()) return { ok: false, error: 'LOMU_AI_URL is not set on this server.', status: aiStatus(u.id) };
    try {
      if (b.action === 'test') return { ok: true, ...(await ping()), status: aiStatus(u.id) };
      if (b.action === 'build') return { ok: true, report: await buildAiMixNow(u.id, userAffinity(u.id)), status: aiStatus(u.id) };
      return { ok: false, error: 'Unknown action', status: aiStatus(u.id) };
    } catch (e) {
      return { ok: false, error: explain(e), status: aiStatus(u.id) };
    }
  });
};
