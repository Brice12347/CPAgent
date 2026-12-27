/**
 * Prints a local sign-in token for a made-up user, shaped like a Clerk session token, standing in
 * for Clerk during development. Usage: npm run dev:token -- <subject>
 */
import { readFile } from 'node:fs/promises';
import { SignJWT, importJWK, type JWK } from 'jose';
import { DEV_DIR, DEV_ISSUER, DEV_ORIGIN } from './services.ts';

export async function devToken(subject: string): Promise<string> {
  const jwk = JSON.parse(await readFile(new URL('user-token-key.json', DEV_DIR), 'utf8')) as JWK;
  const key = await importJWK(jwk, 'RS256');
  return new SignJWT({ azp: DEV_ORIGIN, sid: `sess_dev_${subject}` })
    .setProtectedHeader({ alg: 'RS256', kid: 'dev' })
    .setIssuer(DEV_ISSUER)
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);
}

if (import.meta.main) {
  const subject = process.argv[2];
  if (!subject) {
    console.error('Usage: npm run dev:token -- <subject>');
    process.exit(1);
  }
  console.log(await devToken(subject));
}
