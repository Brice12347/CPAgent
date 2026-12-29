import type { interview } from '@cpagent/contracts';
import { looksGarbled } from '@cpagent/interview/quality';
import { complete, type CerebrasClient } from './cerebras.ts';
import { describeFacts, type Profile } from './profiles.ts';

export type Simulator = {
  reply(messages: interview.ChatMessage[], opts?: { refused?: string }): Promise<string>;
  tokens: { prompt: number; completion: number };
};

function rolePlayPrompt(profile: Profile): string {
  return `You are role-playing a taxpayer in a test of a tax-interview assistant. Everything about you is invented test data. Reply as the taxpayer would in a chat: short, natural, one to three sentences.

## What you know (your 2026 tax facts)
${describeFacts(profile)}
${profile.background ? `\n## Background\n${profile.background}\n` : ''}
## How to answer
- Answer only what the assistant asks. Do not volunteer facts it has not asked about, except where your instructions below say so.
- Give amounts, names, employers, EINs and addresses exactly as listed above, with the same spelling. Write amounts with digits, for example 41,250.17.
- If asked about something not listed above, say you do not have anything like that, or that you are not sure.
- Never type a Social Security number, ITIN, date of birth, bank account number, account type or routing number in the chat. If asked for one, say you will enter it in the private details at the top of the page. Do not write any other full dates either.
- Do not end the conversation yourself. If the assistant says the interview is finished, just say thanks.
${profile.behavior?.length ? `\n## Your instructions for this test\n${profile.behavior.map((b) => `- ${b}`).join('\n')}\n` : ''}`;
}

/** A simulated client driven by a model. It sees only the visible chat, as a real client would. */
export function createSimulator(client: CerebrasClient, model: string, profile: Profile): Simulator {
  const tokens = { prompt: 0, completion: 0 };
  return {
    tokens,
    async reply(messages, opts) {
      // The simulated client needs only the recent conversation.
      const convo = messages.slice(-16).map((m) => ({ role: m.role === 'agent' ? ('user' as const) : ('assistant' as const), content: m.text }));
      if (opts?.refused) {
        convo.push({ role: 'user', content: `(Your last message was not sent: ${opts.refused} Rephrase it without that.)` });
      }
      // The simulated client can garble its reply too; ask again rather than test the agent on noise.
      let text = '';
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await complete(client, model, [{ role: 'system', content: rolePlayPrompt(profile) }, ...convo], { reasoning_effort: 'low' });
        tokens.prompt += res.promptTokens;
        tokens.completion += res.completionTokens;
        text = res.text;
        if (text && !looksGarbled(text)) break;
      }
      return text || 'Sorry, could you repeat that?';
    },
  };
}
