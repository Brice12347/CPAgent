/**
 * What the page says while a turn runs. Every phrase is true of every turn it is used for: none
 * claims to check rules, work anything out or review.
 */
const REPLYING = ['writing', 'drafting', 'composing', 'choosing its words', 'putting a reply together', 'putting it into words'] as const;
/** Only when the client has just answered. */
const ANSWERED = ['noting that down', 'jotting that down', 'putting that in order'] as const;

export const phrasesFor = (answered: boolean): readonly string[] => (answered ? [...REPLYING, ...ANSWERED] : REPLYING);

/** Another phrase at random, never the one on screen. */
export function nextPhrase(phrases: readonly string[], current: string, random: () => number = Math.random): string {
  const others = phrases.filter((p) => p !== current);
  return others[Math.floor(random() * others.length)] ?? current;
}
