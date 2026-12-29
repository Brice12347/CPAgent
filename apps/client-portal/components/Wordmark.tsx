import Link from 'next/link';

/** The name in the top bar. It leads to the landing page from every screen. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <Link href="/welcome" className={className} aria-label="CPAgent, welcome page">
      CPAgent
    </Link>
  );
}
