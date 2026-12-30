import { z } from 'zod';
import { Role, Uuid } from './common.ts';

/** Messages between the CPA and one of their clients, about one return. Apart from the interview: no AI model reads or writes them. */

export const SendMessageRequest = z.object({
  /** Chosen by the sender's page. Sending the same message again, after a lost answer, adds nothing. */
  id: Uuid,
  text: z.string().trim().min(1).max(4000),
});
export type SendMessageRequest = z.infer<typeof SendMessageRequest>;

export const Message = z.object({
  id: Uuid,
  caseId: Uuid,
  from: Role,
  text: z.string(),
  sentAt: z.string(),
});
export type Message = z.infer<typeof Message>;

/** The newest message on the reader's page: everything up to it counts as read. */
export const MarkReadRequest = z.object({ upTo: Uuid });
export type MarkReadRequest = z.infer<typeof MarkReadRequest>;

/** How many messages from the other side the reader has not seen yet. Returns without any are left out. */
export const Unread = z.object({ caseId: Uuid, count: z.int().min(1) });
export type Unread = z.infer<typeof Unread>;
