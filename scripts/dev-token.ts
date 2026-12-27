/**
 * Prints a local sign-in token for a made-up user, standing in for Entra External ID during
 * development. Usage: npm run dev:token -- <subject>
 */
import { readFile } from 'node:fs/promises';
import { SignJWT, importJWK, type JWK } from 'jose';
import { DEV_AUDIENCE, DEV_DIR, DEV_ISSUER } from './services.ts';

export async function devToken(subject: string): Promise<string> {
  const jwk = JSON.parse(await readFile(new URL('user-token-key.json', DEV_DIR), 'utf8')) as JWK;
  const key = await importJWK(jwk, 'RS256');
  return new SignJWT({ oid: subject })
    .setProtectedHeader({ alg: 'RS256', kid: 'dev' })
    .setIssuer(DEV_ISSUER)
    .setAudience(DEV_AUDIENCE)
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
