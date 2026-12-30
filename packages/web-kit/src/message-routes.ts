import { messaging } from '@cpagent/contracts';
import { handleGet, handlePost, idFrom, json, relay } from './api.ts';
import type { DemoMessages } from './demo-messages.ts';
import { callService } from './services.ts';

type Context = { params: Promise<{ caseId: string }> };
const noCase = () => json(404, { error: 'case_not_found' });

/** The route handlers for messages, the same in both apps. The messaging service decides who may do what. */
export function messageRoutes(demoMessages: DemoMessages) {
  return {
    /** The messages of one return. */
    async list(req: Request, { params }: Context) {
      const id = await idFrom(params, 'caseId');
      if (!id) return noCase();
      return handleGet(req, async ({ demo }) => (demo ? demoMessages.list(id) : relay(await callService('messaging', 'GET', `/cases/${id}/messages`))));
    },
    async send(req: Request, { params }: Context) {
      const id = await idFrom(params, 'caseId');
      if (!id) return noCase();
      return handlePost(req, messaging.SendMessageRequest, async ({ body, demo }) => (demo ? demoMessages.send(id, body) : relay(await callService('messaging', 'POST', `/cases/${id}/messages`, body))));
    },
    async markRead(req: Request, { params }: Context) {
      const id = await idFrom(params, 'caseId');
      if (!id) return noCase();
      return handlePost(req, messaging.MarkReadRequest, async ({ body, demo }) => (demo ? demoMessages.markRead(id) : relay(await callService('messaging', 'POST', `/cases/${id}/messages/read`, body))));
    },
    /** How many messages wait for this person, by return. No words, so the page may ask often. */
    async unread(req: Request) {
      return handleGet(req, async ({ demo }) => (demo ? json(200, demoMessages.unread()) : relay(await callService('messaging', 'GET', '/messages/unread'))));
    },
  };
}
