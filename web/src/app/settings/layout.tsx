import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Settings', description: 'Account, sync, devices and playback settings.' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
