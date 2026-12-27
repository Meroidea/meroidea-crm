import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';

import { PlainErrors } from '@/components/forms/plain-errors';
import { FreshPage } from '@/components/layout/fresh-page';
import { ScrollMemory } from '@/components/layout/scroll-memory';
import { NavigationProgress } from '@/components/motion/navigation-progress';
import { UploadScanHost } from '@/components/upload/upload-scan';

import './globals.css';

const inter = Inter({ variable: '--font-inter', subsets: ['latin'] });

/*
 * Shared links need absolute addresses. APP_URL is the site's own address in every environment;
 * the fallback is production, so a build without it still never points at localhost.
 */
const siteUrl = new URL(process.env.APP_URL ?? 'https://crm.meroidea.com');
const title = 'Meroidea: one workspace to run your business';
const description =
  'Keep customers, sales, staff rosters, stock and invoices in the same system. Meroidea is set up for your business, with only the features you need.';

export const metadata: Metadata = {
  metadataBase: siteUrl,
  title: { default: title, template: '%s | Meroidea' },
  description,
  applicationName: 'Meroidea',
  openGraph: {
    type: 'website',
    siteName: 'Meroidea',
    locale: 'en_AU',
    url: '/',
    title,
    description,
  },
  twitter: { card: 'summary_large_image', title, description },
  appleWebApp: { title: 'Meroidea', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { themeColor: '#0b3f7a' };

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    // data-scroll-behavior: smooth scrolling for anchor links, but an instant jump to the top
    // when Next.js moves between pages.
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${inter.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <NavigationProgress />
        <FreshPage />
        <ScrollMemory />
        <PlainErrors />
        {children}
        <UploadScanHost />
      </body>
    </html>
  );
}
