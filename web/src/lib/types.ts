export type ArtistRef = { id?: string; name: string };

// Which part of a LoMu mix a recommended song filled: one of your favourites, a song you have not played by an artist
// you know, an artist new to you, a song you loved long ago, your recent most-played, or a radio neighbour. A play of
// the song keeps the tag, which is how the server learns, per account, which kinds of recommendation land.
export type RecVia = 'familiar' | 'deep' | 'discovery' | 'rewind' | 'repeat' | 'radio';

export type Track = {
  kind: 'song';
  id: string;
  title: string;
  artists: ArtistRef[];
  album?: { id?: string; name: string };
  duration?: number;
  thumb?: string;
  explicit?: boolean;
  video?: boolean;
  why?: string;
  via?: RecVia;
};

export type AlbumCard = {
  kind: 'album';
  id: string;
  title: string;
  subtitle?: string;
  artists: ArtistRef[];
  year?: string;
  thumb?: string;
};

export type PlaylistCard = {
  kind: 'playlist';
  id: string;
  title: string;
  subtitle?: string;
  thumb?: string;
};

export type ArtistCard = {
  kind: 'artist';
  id: string;
  title: string;
  subtitle?: string;
  thumb?: string;
};

export type Item = Track | AlbumCard | PlaylistCard | ArtistCard;

export type Shelf = { title: string; subtitle?: string; items: Item[] };

export type HomeData = { shelves: Shelf[] };

export type ExploreData = {
  trending: Track[];
  newReleases: AlbumCard[];
  moods: { title: string; params: string; browseId: string; color?: string }[];
  shelves: Shelf[];
};

export type SearchData = { top?: Item; songs: Track[]; albums: AlbumCard[]; artists: ArtistCard[]; playlists: PlaylistCard[]; videos: Track[] };

export type AlbumData = {
  id: string;
  title: string;
  artists: ArtistRef[];
  year?: string;
  thumb?: string;
  playlistId?: string;
  description?: string;
  tracks: Track[];
  duration?: string;
  more: Shelf[];
};

export type ArtistData = {
  id: string;
  name: string;
  thumb?: string;
  description?: string;
  subscribers?: string;
  image?: string;
  banner?: string;
  genre?: string;
  origin?: string;
  since?: string;
  bioSource?: string;
  topSongs: Track[];
  shelves: Shelf[];
};

export type PlaylistData = {
  id: string;
  title: string;
  author?: string;
  thumb?: string;
  description?: string;
  trackCount?: string;
  tracks: Track[];
};

export type LyricsLine = { t: number; text: string };
export type LyricsData = { synced: boolean; lines: LyricsLine[]; source: string } | null;
