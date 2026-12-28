import { ClerkProvider } from '@clerk/nextjs';
import type { Metadata, Viewport } from 'next';
import { Inter, Instrument_Serif, JetBrains_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import { isDemo } from '../lib/demo.ts';
import './globals.css';

// Self-hosted at build time by next/font: the browser makes no font requests to Google.
const serif = Instrument_Serif({ weight: '400', style: ['normal', 'italic'], subsets: ['latin'], variable: '--font-serif', display: 'swap' });
const sans = Inter({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'CPAgent',
  description: 'Your tax interview, for your CPA.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#0e0f11',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const body = (
    <html lang="en" className={`${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body>{children}</body>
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
