import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Wrapped', description: 'Your year in music.' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
