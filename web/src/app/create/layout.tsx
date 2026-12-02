import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Create', description: 'Make playlists, import your music and see how you listen.' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
