import type { Track } from '@/lib/types';

export type PoolOptions = {
  fetch: (id: string) => Promise<Track[]>;
  warm: (id: string) => boolean;
  concurrency: number;
  budget: number;
  dripMs: number;
  sleep?: (ms: number) => Promise<void>;
};

export type Loaded = { map: Map<string, Track[]>; ok: number; skipped: number };

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

export function createPool(o: PoolOptions) {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const queue = new Set<string>();
  let dripping = false;

  const drip = (ids: string[]) => {
    for (const id of ids) if (!o.warm(id)) queue.add(id);
    if (dripping || !queue.size) return;
    dripping = true;
    void (async () => {
      while (queue.size) {
        const id = queue.values().next().value as string;
        queue.delete(id);
        if (!o.warm(id)) await o.fetch(id).catch(() => {});
        await sleep(o.dripMs);
      }
      dripping = false;
    })();
  };

  const session = () => {
    let left = o.budget;
    return {
      async load(seeds: Track[], perSeed: number): Promise<Loaded> {
        const map = new Map<string, Track[]>();
        const plan = seeds.map((s) => {
          const free = o.warm(s.id);
          const take = free || left > 0;
          if (!free && take) left--;
          return { seed: s, take };
        });
        let ok = 0;
        await mapLimit(
          plan.filter((p) => p.take),
          o.concurrency,
          async ({ seed }) => {
            try {
              map.set(seed.id, (await o.fetch(seed.id)).filter((t) => t.id !== seed.id).slice(0, perSeed));
              ok++;
            } catch {
              map.set(seed.id, []);
            }
          },
        );
        const skipped = plan.filter((p) => !p.take).map((p) => p.seed);
        for (const s of skipped) map.set(s.id, []);
        drip(skipped.map((s) => s.id));
        return { map, ok, skipped: skipped.length };
      },
    };
  };

  return { session, pending: () => queue.size };
}

export type Session = ReturnType<ReturnType<typeof createPool>['session']>;
