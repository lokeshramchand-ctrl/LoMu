import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Explore', description: 'New releases, trending music and moods.' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
