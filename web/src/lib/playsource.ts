// Where a play came from. Every client records it on the play, so the server can weigh each signal by how the
// listener reached the song: a song they searched for says more about their taste than one the radio picked for them,
// and a skip inside their own album says less than a skip of a recommendation.

export type PlaySource = 'search' | 'library' | 'album' | 'artist' | 'playlist' | 'explore' | 'radio' | 'mix' | 'remote' | 'other';
export type PlayDevice = 'web' | 'desktop' | 'android' | 'ios' | 'other';
// lomu: measured by a LoMu player. The others were imported, so completion and skips were inferred, not measured.
export type PlayOrigin = 'lomu' | 'spotify' | 'ytm' | 'import';

// organic: the listener chose the song, or the album or artist it is on. editorial: someone else's list (YouTube
// playlists, charts, trending). programmed: a recommender picked it (LoMu mixes, radio, autoplay). unknown: older plays
// recorded before sources existed, and contexts that do not say who chose the song.
export type SourceGroup = 'organic' | 'editorial' | 'programmed' | 'unknown';

export const SOURCES: readonly PlaySource[] = ['search', 'library', 'album', 'artist', 'playlist', 'explore', 'radio', 'mix', 'remote', 'other'];
export const GROUPS: readonly SourceGroup[] = ['organic', 'editorial', 'programmed', 'unknown'];

export const SOURCE_GROUP: Record<PlaySource, SourceGroup> = {
  search: 'organic',
  library: 'organic',
  album: 'organic',
  artist: 'organic',
  playlist: 'editorial',
  explore: 'editorial',
  radio: 'programmed',
  mix: 'programmed',
  remote: 'unknown',
  other: 'unknown',
};

const KNOWN = new Set<string>(SOURCES);
const DEVICES = new Set<string>(['web', 'desktop', 'android', 'ios', 'other']);
const ORIGINS = new Set<string>(['lomu', 'spotify', 'ytm', 'import']);

// Plays arrive from clients, so anything outside the known values is treated as unknown rather than trusted.
export const cleanSource = (v: unknown): PlaySource | undefined => (typeof v === 'string' && KNOWN.has(v) ? (v as PlaySource) : undefined);
export const cleanDevice = (v: unknown): PlayDevice | undefined => (typeof v === 'string' && DEVICES.has(v) ? (v as PlayDevice) : undefined);
export const cleanOrigin = (v: unknown): PlayOrigin | undefined => (typeof v === 'string' && ORIGINS.has(v) ? (v as PlayOrigin) : undefined);

export const groupOf = (src: PlaySource | undefined): SourceGroup => (src ? SOURCE_GROUP[src] : 'unknown');

// The web player's queue sources ("album:ID", "search:q", "home-mix", "user:ID", "liked", ...) mapped to a category.
// rec: the song carries a LoMu recommendation tag, so a generic shelf click came from a mix.
export function sourceOf(raw: string | null | undefined, rec = false): PlaySource {
  const head = (raw ?? '').split(/[:-]/)[0];
  switch (head) {
    case 'search':
      return 'search';
    case 'liked':
    case 'user':
    case 'library':
    case 'history':
    case 'wrapped':
    case 'insights':
      return 'library';
    case 'album':
      return 'album';
    case 'artist':
      return 'artist';
    case 'playlist':
      return 'playlist';
    case 'explore':
      return 'explore';
    case 'radio':
      return 'radio';
    case 'mix':
    case 'home':
      return 'mix';
    case 'remote':
      return 'remote';
    case 'shelf':
      return rec ? 'mix' : 'explore';
    default:
      return rec ? 'mix' : 'other';
  }
}

// The source of a song the player is about to play. autoplayed: autoplay appended it after the listener's own queue
// ran out, so the radio picked it. The seed of a radio was picked by the listener, from a mix when it carries a
// recommendation tag. Anything else follows the queue it was played from.
export function playSource(raw: string | null | undefined, t: { id: string; via?: string }, autoplayed: boolean): PlaySource {
  if (autoplayed) return 'radio';
  if (raw === `radio:${t.id}`) return t.via ? 'mix' : 'other';
  return sourceOf(raw, !!t.via);
}

// Spotify's Extended Streaming History says why each song started (reason_start) but not from which screen.
// A song the listener clicked, or went back to, was chosen; a song that followed the last one is left unknown.
export function spotifyStart(reason: string | null | undefined): PlaySource {
  switch (reason) {
    case 'clickrow':
    case 'clickside':
    case 'playbtn':
    case 'uriopen':
    case 'popup':
    case 'backbtn':
      return 'library';
    case 'remote':
      return 'remote';
    default:
      return 'other';
  }
}

export function deviceOfPlatform(platform: string | null | undefined): PlayDevice {
  const p = (platform ?? '').toLowerCase();
  if (p.includes('android')) return 'android';
  if (p.includes('ios') || p.includes('iphone') || p.includes('ipad')) return 'ios';
  if (p.includes('web')) return 'web';
  if (p.includes('windows') || p.includes('os x') || p.includes('osx') || p.includes('linux') || p.includes('desktop')) return 'desktop';
  return 'other';
}
