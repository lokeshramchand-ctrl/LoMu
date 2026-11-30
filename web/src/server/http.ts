import 'server-only';
import { audit } from './audit';
import { requireUser, type User } from './auth';
import { BadInput, ID, isBadInput, match } from './input';
import { guard, limiter, scaled } from './ratelimit';

// Catalogue calls go out to YouTube, so they get a tighter per-user budget than the rest of the API.
const catalogue = limiter(scaled(180), 60_000);

// Typing fires search/suggest per keystroke and import resolves up to 30 songs per call, so each gets its own tighter budget on top of the shared one.
export const budgets = {
  search: limiter(scaled(60), 60_000),
  suggest: limiter(scaled(120), 60_000),
  import: limiter(scaled(20), 60_000),
};

export async function json<T>(fn: (user: User) => Promise<T>, maxAge = 0, budget?: keyof typeof budgets): Promise<Response> {
  const user = await requireUser();
  if (user instanceof Response) return user;
  const slow = guard(catalogue, String(user.id), 'catalogue');
  if (slow) return slow;
  const tight = budget && guard(budgets[budget], String(user.id), budget);
  if (tight) return tight;
  try {
    const data = await fn(user);
    return Response.json(data, {
      headers: { 'cache-control': maxAge ? `private, max-age=${maxAge}` : 'no-store' },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (isBadInput(e)) return Response.json({ error: message }, { status: 400 });
    audit('api_error', { uid: user.id, message: message.slice(0, 300) });
    return Response.json({ error: message }, { status: 502 });
  }
}

// Call inside the json() callback so a bad id becomes a 400.
export const idParam = async (ctx: { params: Promise<{ id: string }> }) => {
  let raw: string;
  try {
    raw = decodeURIComponent((await ctx.params).id);
  } catch {
    throw new BadInput('id is not valid');
  }
  return match(raw, 'id', ID);
};
