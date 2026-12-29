import { ClerkProvider } from '@clerk/nextjs';
import type { Metadata, Viewport } from 'next';
import { Hedvig_Letters_Serif, Public_Sans } from 'next/font/google';
import type { ReactNode } from 'react';
import { isDemo } from '../lib/demo.ts';
import './globals.css';

// Self-hosted at build time by next/font: the browser makes no font requests to Google.
const serif = Hedvig_Letters_Serif({ weight: '400', subsets: ['latin'], variable: '--font-serif', display: 'swap' });
const sans = Public_Sans({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });

export const metadata: Metadata = {
  title: 'CPAgent',
  description: 'Your tax interview, for your CPA.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#0e3a77',
  colorScheme: 'light',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const body = (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      {/* Browser extensions such as Grammarly add attributes to <body> before React starts. This
          silences that mismatch only: it covers this one element, not anything inside it. */}
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
  // In demo mode Clerk is used only to preview the sign-in form, and only when a publishable key is
  // set: with no key, Clerk would provision temporary keys on its own.
  if (isDemo() && !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) return body;
  return (
    <ClerkProvider signInUrl="/sign-in" signUpUrl="/sign-in" telemetry={false}>
      {body}
    </ClerkProvider>
  );
}
