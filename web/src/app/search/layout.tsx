import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Search', description: 'Search songs, artists, albums and playlists.' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
