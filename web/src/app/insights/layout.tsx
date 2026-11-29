import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Insights', description: 'What you listened to this week and over time.' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
