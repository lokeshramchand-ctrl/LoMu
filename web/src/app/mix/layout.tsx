import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Mix', description: 'A mix made from what you listen to.' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
