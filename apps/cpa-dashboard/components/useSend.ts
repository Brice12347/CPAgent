'use client';

import { post } from '@cpagent/web-kit/client.ts';
import type { ApiResult } from '@cpagent/web-kit/client.ts';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { problemText } from '../lib/wording.ts';
import { useKeepFocus } from './ui.tsx';

/**
 * Sends one action and brings the page up to date afterwards, also after a refusal: that usually
 * means something has changed since the page was opened.
 */
export function useSend() {
  const router = useRouter();
  const [refreshing, refresh] = useTransition();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const busy = sending || refreshing;
  const keepFocus = useKeepFocus(busy);

  async function send<T>(path: string, body: unknown): Promise<ApiResult<T>> {
    keepFocus();
    setSending(true);
    setError(null);
    const res = await post<T>(path, body);
    setSending(false);
    if (!res.ok) setError(problemText(res.error));
    if (res.ok || res.status === 409 || res.status === 404) refresh(() => router.refresh());
    return res;
  }
  return { send, busy, error, setError };
}
