import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Media', description: 'Your liked songs, playlists, albums and artists.' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
