import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { Providers } from '@/components/Providers';
import { StyleRegistry } from '@/components/StyleRegistry';
import './globals.css';

// The cuts are ~2 MB each, so they load when used instead of being preloaded on every page.
const sfText = localFont({
  src: [
    { path: '../assets/fonts/SF-Pro-Text-Regular.otf', weight: '400' },
    { path: '../assets/fonts/SF-Pro-Text-Medium.otf', weight: '500' },
    { path: '../assets/fonts/SF-Pro-Text-Semibold.otf', weight: '600' },
    { path: '../assets/fonts/SF-Pro-Text-Bold.otf', weight: '700' },
  ],
  variable: '--font-sf-text',
  display: 'swap',
  preload: false,
});
const sfDisplay = localFont({
  src: [
    { path: '../assets/fonts/SF-Pro-Display-Semibold.otf', weight: '600' },
    { path: '../assets/fonts/SF-Pro-Display-Bold.otf', weight: '700' },
  ],
  variable: '--font-sf-display',
  display: 'swap',
  preload: false,
});

export const metadata: Metadata = {
  title: { default: 'LoMu · your music on every device', template: '%s · LoMu' },
  description: 'LoMu is your music on every device.',
  applicationName: 'LoMu',
  manifest: '/manifest.webmanifest',
  icons: { icon: [{ url: '/favicon-48.png', sizes: '48x48' }, { url: '/icon-192.png', sizes: '192x192' }], apple: '/apple-icon.png' },
  appleWebApp: { capable: true, title: 'LoMu', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0b0c' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sfText.variable} ${sfDisplay.variable}`} data-theme="dark" suppressHydrationWarning>
      <body>
        <StyleRegistry>
          <Providers>{children}</Providers>
        </StyleRegistry>
      </body>
    </html>
  );
}
