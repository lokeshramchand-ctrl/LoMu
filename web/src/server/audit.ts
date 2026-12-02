import 'server-only';

// One JSON line per security event on stdout (journald / docker logs pick it up). Never pass passwords or tokens in here.
export function audit(event: string, fields: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ t: new Date().toISOString(), audit: event, ...fields }));
}
