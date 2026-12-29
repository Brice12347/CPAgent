import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { baseConfigSchema } from '@cpagent/service-kit';
import { fakeReader, fakeScanner } from './fakes.ts';
import { localStorage } from './local-storage.ts';
import type { DocumentReader, FileStorage, MalwareScanner } from './ports.ts';

/**
 * Only the development stand-ins exist so far. The Azure Blob, malware scan and Document
 * Intelligence adapters come later, each as another value here.
 */
export const configSchema = baseConfigSchema.extend({
  DOCUMENTS_STORAGE: z.enum(['local']).default('local'),
  DOCUMENTS_SCANNER: z.enum(['fake']).default('fake'),
  DOCUMENTS_READER: z.enum(['fake']).default('fake'),
  DOCUMENTS_LOCAL_DIR: z.string().min(1).default(fileURLToPath(new URL('../../../.dev/documents', import.meta.url))),
  /** Development only: the 32-byte key for local files, base64. */
  DOCUMENTS_LOCAL_KEY_B64: z.string().optional(),
});
export type DocumentsConfig = z.infer<typeof configSchema>;

export type Adapters = { storage: FileStorage; scanner: MalwareScanner; reader: DocumentReader };

export function createAdapters(c: Pick<DocumentsConfig, 'NODE_ENV' | 'DOCUMENTS_LOCAL_DIR' | 'DOCUMENTS_LOCAL_KEY_B64'>): Adapters {
  // Real files must be scanned, stored in Azure and read by a vendor under contract.
  if (c.NODE_ENV === 'production') {
    throw new Error('The documents service has only development stand-ins for storage, malware scanning and reading, which are not allowed in production');
  }
  if (!c.DOCUMENTS_LOCAL_KEY_B64) throw new Error('DOCUMENTS_LOCAL_KEY_B64 is required with local storage');
  return { storage: localStorage(c.DOCUMENTS_LOCAL_DIR, Buffer.from(c.DOCUMENTS_LOCAL_KEY_B64, 'base64')), scanner: fakeScanner, reader: fakeReader };
}
