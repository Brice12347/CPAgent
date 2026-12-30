import { createDemoMessages } from '@cpagent/web-kit/demo-messages.ts';
import { messageRoutes } from '@cpagent/web-kit/message-routes.ts';
import { demoCaseOf } from './demo-data.ts';

export const demoMessages = createDemoMessages('cpa', () => ({
  [demoCaseOf('Dana Whitfield')]: [{ from: 'client', text: 'Hello, I found one more form from my bank. Do you need it, or is it too late?', ago: 130 }],
  [demoCaseOf('Priya Raman')]: [
    { from: 'client', text: 'I moved in August. Which address should I give?', ago: 48 },
    { from: 'client', text: 'I can also send you my lease if that helps.', ago: 45 },
  ],
}));

/** Messages with clients. The route handlers under app/api use these. */
export const messages = messageRoutes(demoMessages);
