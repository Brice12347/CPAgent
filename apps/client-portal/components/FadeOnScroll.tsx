'use client';

import { useEffect } from 'react';

/**
 * Fades in each element marked data-fade the first time it scrolls into view.
 *
 * The page is sent with everything visible, and this only holds back what is still below the
 * window. landing.module.css shows it all again in print, with reduced motion, and to a keyboard
 * user whose focus lands inside an element that has not faded in yet.
 */
export function FadeOnScroll() {
  useEffect(() => {
    const below = [...document.querySelectorAll<HTMLElement>('[data-fade]')].filter((el) => el.getBoundingClientRect().top > window.innerHeight);
    const seen = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          (entry.target as HTMLElement).dataset['fade'] = 'shown';
          seen.unobserve(entry.target);
        }
      },
      // A little way up the window, so the fade is seen rather than missed at the very edge.
      { rootMargin: '0px 0px -10% 0px' },
    );
    for (const el of below) {
      el.dataset['fade'] = 'waiting';
      seen.observe(el);
    }
    return () => {
      seen.disconnect();
      for (const el of below) el.dataset['fade'] = 'shown';
    };
  }, []);
  return null;
}
