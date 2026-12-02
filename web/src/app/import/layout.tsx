import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Import', description: 'Bring your playlists and listening history from Google Takeout.' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
