import { ClerkProvider } from '@clerk/nextjs';
import { isDemo } from '@cpagent/web-kit/demo.ts';
import type { Metadata, Viewport } from 'next';
import { Hedvig_Letters_Serif, Public_Sans } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

// Self-hosted at build time by next/font: the browser makes no font requests to Google.
const serif = Hedvig_Letters_Serif({ weight: '400', subsets: ['latin'], variable: '--font-serif', display: 'swap' });
const sans = Public_Sans({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });

// The same title on every page: a client's name never belongs in the browser's history.
export const metadata: Metadata = {
  title: 'CPAgent for CPAs',
  description: 'Review what your clients told CPAgent.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#0e3a77', colorScheme: 'light' };

export default function RootLayout({ children }: { children: ReactNode }) {
  const body = (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      {/* Browser extensions add attributes to <body> before React starts. This covers that one element only. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
  // In demo mode Clerk is used only to preview the sign-in form, and only when a publishable key is set.
  if (isDemo() && !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) return body;
  return (
    <ClerkProvider signInUrl="/sign-in" telemetry={false}>
      {body}
    </ClerkProvider>
  );
}
