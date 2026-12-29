'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { get, mayStillBeRunning, post, upload } from '../lib/client.ts';
import type { ApiResult } from '../lib/client.ts';
import { fileProblem, isBusy, nextLook, problemText, questionIn } from '../lib/documents.ts';
import type { LookAlike, TaxDocument, TaxDocumentDetail } from '../lib/documents.ts';

/** A file on its way, or one that was refused. It is only ever named by its type and size. */
export type Sending = { key: string; type: string; size: number; problem: string | null };
export type Decided = { ok: true } | { ok: false; error: string; question: LookAlike[] | null; /** The service refused because of how things stand now, so what the page shows may be old. */ status409: boolean };

/**
 * The client's tax forms: what is there, how far each has got, and what can be done with them.
 * Every look is audited, so it looks only while a file is being read and the page is in view.
 */
export function useDocuments(caseId: string) {
  const [list, setList] = useState<TaxDocument[]>([]);
  const [details, setDetails] = useState<ReadonlyMap<string, TaxDocumentDetail>>(new Map());
  const [sending, setSending] = useState<Sending[]>([]);
  /** Why the list could not be read, if it could not. */
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const looks = useRef(0);
  /** Counts the changes made here, so a look that began before one does not undo it. */
  const changes = useRef(0);
  const [tick, setTick] = useState(0);
  /** True when a file has been in the works for so long that the page has stopped looking by itself. */
  const [stalled, setStalled] = useState(false);
  /** Why a document could not be opened, by id. */
  const [closed, setClosed] = useState<ReadonlyMap<string, string>>(new Map());

  /** Looks again from the start of its rhythm, also after it had stopped. */
  const restart = useCallback(() => {
    looks.current = 0;
    setStalled(false);
    setTick((t) => t + 1);
  }, []);

  const put = (doc: TaxDocument) => setList((all) => (all.some((d) => d.id === doc.id) ? all.map((d) => (d.id === doc.id ? doc : d)) : [doc, ...all]));

  const look = useCallback(async () => {
    const began = changes.current;
    const res = await get<TaxDocument[]>(`/api/cases/${caseId}/documents`);
    setLoaded(true);
    if (!res.ok) return setProblem(res.error);
    setProblem(null);
    if (began === changes.current) setList([...res.data].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }, [caseId]);

  useEffect(() => void look(), [look]);

  // While something is being read, look again after a while, and only when the page is in view.
  const busy = list.some(isBusy);
  useEffect(() => {
    if (!busy) {
      looks.current = 0;
      return;
    }
    const wait = nextLook(looks.current);
    if (wait === null) return setStalled(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = () => {
      if (document.hidden) return;
      looks.current++;
      void look().then(() => setTick((t) => t + 1));
    };
    const start = () => {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(go, wait * 1000);
    };
    start();
    document.addEventListener('visibilitychange', start);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', start);
    };
  }, [busy, tick, look]);

  const open = useCallback(async (id: string): Promise<string | null> => {
    setClosed((all) => new Map([...all].filter(([k]) => k !== id)));
    const res = await get<TaxDocumentDetail>(`/api/documents/${id}`);
    if (!res.ok) {
      setClosed((all) => new Map(all).set(id, res.error));
      return res.error;
    }
    setDetails((all) => new Map(all).set(id, res.data));
    put(res.data);
    return null;
  }, []);

  /** Files on their way, one batch after another. */
  const uploads = useRef<Promise<void>>(Promise.resolve());
  const settled = () => uploads.current;
  function add(files: Iterable<File>): Promise<void> {
    const batch = [...files];
    return (uploads.current = uploads.current.then(() => sendAll(batch)));
  }
  async function sendAll(files: File[]) {
    for (const file of files) {
      const key = crypto.randomUUID();
      const refused = fileProblem(file);
      setSending((all) => [...all, { key, type: file.type, size: file.size, problem: refused }]);
      if (refused) continue;
      // One after another, which is kinder to a phone's connection.
      const res = await upload<TaxDocument>(`/api/cases/${caseId}/documents`, file);
      changes.current++;
      restart();
      if (res.ok) {
        put(res.data);
        setSending((all) => all.filter((s) => s.key !== key));
      } else {
        setSending((all) => all.map((s) => (s.key === key ? { ...s, problem: res.error } : s)));
        // The answer may be lost while the file arrived: the list knows.
        if (mayStillBeRunning(res.error)) void look();
      }
    }
  }
  const dismiss = (key: string) => setSending((all) => all.filter((s) => s.key !== key));

  /** Sends a decision. If its answer is lost, the document itself says whether it went in. */
  async function decide(id: string, decision: object & { id: string; decision: 'accept' | 'reject' }): Promise<Decided> {
    const res = await post<TaxDocumentDetail>(`/api/documents/${id}/review`, { forms: [decision] });
    changes.current++;
    if (res.ok) {
      setDetails((all) => new Map(all).set(id, res.data));
      put(res.data);
      return { ok: true };
    }
    const question = questionIn(res.error, res.body);
    if (!question && (mayStillBeRunning(res.error) || res.status === 409)) {
      const now = await get<TaxDocumentDetail>(`/api/documents/${id}`);
      if (now.ok) {
        setDetails((all) => new Map(all).set(id, now.data));
        put(now.data);
        const wanted = decision.decision === 'accept' ? 'accepted' : 'rejected';
        if (mayStillBeRunning(res.error) && now.data.forms.find((f) => f.id === decision.id)?.decision === wanted) return { ok: true };
      }
    }
    return { ok: false, error: res.error, question, status409: res.status === 409 };
  }

  async function change(id: string, what: 'reject' | 'retry'): Promise<string | null> {
    const res: ApiResult<TaxDocument> = await post(`/api/documents/${id}/${what}`, {});
    changes.current++;
    restart();
    if (res.ok) put(res.data);
    else void look();
    return res.ok ? null : problemText(res.error);
  }

  return { list, details, closed, stalled, restart, sending, problem, loaded, look, open, add, settled, dismiss, decide, remove: (id: string) => change(id, 'reject'), retry: (id: string) => change(id, 'retry') };
}
export type Documents = ReturnType<typeof useDocuments>;
