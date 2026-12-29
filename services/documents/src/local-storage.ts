import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileRef, FileStorage } from './ports.ts';

const aad = (r: FileRef) => Buffer.from(`cpagent-documents-v1|${r.id}|${r.tenantId}|${r.caseId}`, 'utf8');

/**
 * Development and tests only: files in a folder, encrypted with AES-256-GCM. The encryption is
 * bound to the document, so a file copied over another one does not open. Production will use
 * Azure Blob Storage, and the service refuses to start there with this.
 */
export function localStorage(dir: string, key: Buffer): FileStorage {
  if (key.length !== 32) throw new Error('The local document key must be 32 bytes');
  const pathOf = (r: FileRef) => join(dir, `${r.id}.enc`);
  return {
    async put(ref, bytes) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(aad(ref));
      const sealed = Buffer.concat([cipher.update(bytes), cipher.final()]);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      // Written aside and renamed, so a crash never leaves half a file under the real name.
      const temp = `${pathOf(ref)}.${randomBytes(6).toString('hex')}.tmp`;
      await writeFile(temp, Buffer.concat([iv, cipher.getAuthTag(), sealed]), { mode: 0o600 });
      await rename(temp, pathOf(ref));
    },
    async get(ref) {
      let stored: Buffer;
      try {
        stored = await readFile(pathOf(ref));
      } catch (err) {
        if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return null;
        throw err;
      }
      const decipher = createDecipheriv('aes-256-gcm', key, stored.subarray(0, 12)).setAAD(aad(ref));
      decipher.setAuthTag(stored.subarray(12, 28));
      return Buffer.concat([decipher.update(stored.subarray(28)), decipher.final()]);
    },
    async delete(ref) {
      await rm(pathOf(ref), { force: true });
    },
  };
}
