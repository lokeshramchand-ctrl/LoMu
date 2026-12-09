import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { Providers } from '@/components/Providers';
import { StyleRegistry } from '@/components/StyleRegistry';
import './globals.css';

const sohne = localFont({
  src: [
    { path: '../assets/fonts/Sohne-Leicht.woff2', weight: '100 300', style: 'normal' },
    { path: '../assets/fonts/Sohne-Buch.woff2', weight: '400', style: 'normal' },
    { path: '../assets/fonts/Sohne-Kraftig.woff2', weight: '500', style: 'normal' },
    { path: '../assets/fonts/Sohne-Halbfett.woff2', weight: '600 900', style: 'normal' },
  ],
  variable: '--font-sf-text',
  display: 'swap',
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
    <html lang="en" className={`${sohne.variable}`} data-theme="dark" suppressHydrationWarning>
      <body>
        <StyleRegistry>
          <Providers>{children}</Providers>
        </StyleRegistry>
      </body>
    </html>
  );
}
