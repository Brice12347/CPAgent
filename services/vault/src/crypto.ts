import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { TokenCredential } from '@azure/identity';
import { CryptographyClient } from '@azure/keyvault-keys';

/** Wraps and unwraps per-value data keys with a master key that never leaves its key store. */
export type KeyWrapper = {
  wrap(dataKey: Buffer): Promise<{ wrapped: Buffer; keyId: string }>;
  unwrap(wrapped: Buffer, keyId: string): Promise<Buffer>;
};

/**
 * Development and tests only: a master key held in memory. Production uses Azure Key Vault, and
 * the vault service refuses to start in production with this wrapper.
 */
export function localKeyWrapper(masterKey: Buffer, keyId = 'local-dev-v1'): KeyWrapper {
  if (masterKey.length !== 32) throw new Error('The local master key must be 32 bytes');
  return {
    async wrap(dataKey) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', masterKey, iv);
      const ct = Buffer.concat([cipher.update(dataKey), cipher.final()]);
      return { wrapped: Buffer.concat([iv, cipher.getAuthTag(), ct]), keyId };
    },
    async unwrap(wrapped, id) {
      if (id !== keyId) throw new Error(`Unknown key id ${id}`);
      const decipher = createDecipheriv('aes-256-gcm', masterKey, wrapped.subarray(0, 12));
      decipher.setAuthTag(wrapped.subarray(12, 28));
      return Buffer.concat([decipher.update(wrapped.subarray(28)), decipher.final()]);
    },
  };
}

/** Production: an RSA key in Azure Key Vault wraps the data keys with RSA-OAEP-256. */
export function azureKeyWrapper(keyId: string, credential: TokenCredential): KeyWrapper {
  const clients = new Map<string, CryptographyClient>();
  const client = (id: string) => {
    let c = clients.get(id);
    if (!c) clients.set(id, (c = new CryptographyClient(id, credential)));
    return c;
  };
  return {
    async wrap(dataKey) {
      const res = await client(keyId).wrapKey('RSA-OAEP-256', dataKey);
      // res.keyID names the exact key version, so unwrapping keeps working after rotation.
      return { wrapped: Buffer.from(res.result), keyId: res.keyID ?? keyId };
    },
    async unwrap(wrapped, id) {
      const res = await client(id).unwrapKey('RSA-OAEP-256', wrapped);
      return Buffer.from(res.result);
    },
  };
}

export type Sealed = { ciphertext: Buffer; iv: Buffer; authTag: Buffer; wrappedKey: Buffer; keyId: string };

/**
 * Encrypts a value with a fresh AES-256-GCM data key. The additional data binds the ciphertext to
 * its row, so a ciphertext copied into another row will not decrypt.
 */
export async function seal(wrapper: KeyWrapper, plaintext: string, aad: string): Promise<Sealed> {
  const dataKey = randomBytes(32);
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const { wrapped, keyId } = await wrapper.wrap(dataKey);
    return { ciphertext, iv, authTag: cipher.getAuthTag(), wrappedKey: wrapped, keyId };
  } finally {
    dataKey.fill(0);
  }
}

export async function open(wrapper: KeyWrapper, sealed: Sealed, aad: string): Promise<string> {
  const dataKey = await wrapper.unwrap(sealed.wrappedKey, sealed.keyId);
  try {
    const decipher = createDecipheriv('aes-256-gcm', dataKey, sealed.iv);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(sealed.authTag);
    return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString('utf8');
  } finally {
    dataKey.fill(0);
  }
}

export const aadFor = (r: { id: string; tenantId: string; caseId: string; kind: string; subject: string }) =>
  `cpagent-vault-v1|${r.id}|${r.tenantId}|${r.caseId}|${r.kind}|${r.subject}`;
