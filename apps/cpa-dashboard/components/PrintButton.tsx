'use client';

import { ui } from './ui.tsx';

export function PrintButton() {
  return (
    <button type="button" className={ui.secondary} onClick={() => window.print()}>
      Print or save as PDF
    </button>
  );
}
