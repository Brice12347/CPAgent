import { createDemoMessages } from '@cpagent/web-kit/demo-messages.ts';
import { messageRoutes } from '@cpagent/web-kit/message-routes.ts';
import { CASE_ID, DOCUMENTS_CASE_ID, EARLIER_CASE_ID, SLOW_CASE_ID } from './demo-data.ts';

const hello = [{ from: 'cpa' as const, text: 'Hello Dana. Take your time with the interview, and write to me here if something is unclear.', ago: 95 }];

/** Messages with the client's CPA. The route handlers under app/api use these. */
export const messages = messageRoutes(createDemoMessages('client', () => ({ [CASE_ID]: hello, [DOCUMENTS_CASE_ID]: hello, [EARLIER_CASE_ID]: [{ from: 'cpa', text: 'The IRS has a question about this return. Do you still have the letter?', ago: 30 }], [SLOW_CASE_ID]: hello })));
