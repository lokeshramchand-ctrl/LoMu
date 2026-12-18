import { hubProfile } from '@/server/hub';
import { json } from '@/server/http';
import { recsProfile } from '@/server/recs';

export const dynamic = 'force-dynamic';

// How the server models the signed-in account: where its plays come from, how much each source counts, its mix
// balance and how its recommendations landed. Each account only ever sees its own. Signed in to a home server, the
// profile comes from there, like the mixes.
export const GET = () => json(async (u) => (await hubProfile()) ?? (await recsProfile(u.id)));
