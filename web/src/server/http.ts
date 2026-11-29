import 'server-only';
import { audit } from './audit';
import { requireUser, type User } from './auth';

export async function json<T>(fn: (user: User) => Promise<T>, maxAge = 0): Promise<Response> {
  const user = await requireUser();
  if (user instanceof Response) return user;
  try {
    const data = await fn(user);
    return Response.json(data, {
      headers: { 'cache-control': maxAge ? `private, max-age=${maxAge}` : 'no-store' },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    audit('api_error', { uid: user.id, message: message.slice(0, 300) });
    return Response.json({ error: message }, { status: 502 });
  }
}

export const idParam = async (ctx: { params: Promise<{ id: string }> }) => decodeURIComponent((await ctx.params).id);
