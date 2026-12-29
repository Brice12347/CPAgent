import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { baseConfigSchema } from '@cpagent/service-kit';
import { azureReader } from './azure-reader.ts';
import { fakeReader, fakeScanner } from './fakes.ts';
import { localStorage } from './local-storage.ts';
import type { DocumentReader, FileStorage, MalwareScanner } from './ports.ts';

/**
 * Reading can use Azure Document Intelligence. Storage and malware scanning have only their
 * development stand-ins so far; Azure Blob and a scanner come later, each as another value here.
 */
export const configSchema = baseConfigSchema.extend({
  DOCUMENTS_STORAGE: z.enum(['local']).default('local'),
  DOCUMENTS_SCANNER: z.enum(['fake']).default('fake'),
  /** `azure` sends files to Microsoft: made-up forms only, until its contract terms are in place (docs/COMPLIANCE.md). */
  DOCUMENTS_READER: z.enum(['fake', 'azure']).default('fake'),
  AZURE_DOCUMENT_ENDPOINT: z.string().optional(),
  AZURE_DOCUMENT_KEY: z.string().optional(),
  DOCUMENTS_LOCAL_DIR: z.string().min(1).default(fileURLToPath(new URL('../../../.dev/documents', import.meta.url))),
  /** Development only: the 32-byte key for local files, base64. */
  DOCUMENTS_LOCAL_KEY_B64: z.string().optional(),
});
export type DocumentsConfig = z.infer<typeof configSchema>;

export type Adapters = { storage: FileStorage; scanner: MalwareScanner; reader: DocumentReader };

function createReader(c: Partial<Pick<DocumentsConfig, 'DOCUMENTS_READER' | 'AZURE_DOCUMENT_ENDPOINT' | 'AZURE_DOCUMENT_KEY'>>, onNotDeleted?: () => void): DocumentReader {
  if (c.DOCUMENTS_READER !== 'azure') return fakeReader;
  if (!c.AZURE_DOCUMENT_ENDPOINT || !c.AZURE_DOCUMENT_KEY) throw new Error('AZURE_DOCUMENT_ENDPOINT and AZURE_DOCUMENT_KEY are required to read with Azure');
  if (!/^https:\/\/[a-z0-9-]+\.cognitiveservices\.azure\.com\/?$/.test(c.AZURE_DOCUMENT_ENDPOINT)) throw new Error('AZURE_DOCUMENT_ENDPOINT is not the address of an Azure Document Intelligence resource');
  return azureReader({ endpoint: c.AZURE_DOCUMENT_ENDPOINT, key: c.AZURE_DOCUMENT_KEY, onNotDeleted });
}

type AdapterConfig = Pick<DocumentsConfig, 'NODE_ENV' | 'DOCUMENTS_LOCAL_DIR' | 'DOCUMENTS_LOCAL_KEY_B64'> & Parameters<typeof createReader>[0];
export function createAdapters(c: AdapterConfig, onNotDeleted?: () => void): Adapters {
  // Real files must be scanned, stored in Azure and read by a vendor under contract.
  if (c.NODE_ENV === 'production') {
    throw new Error('The documents service has only development stand-ins for storage and malware scanning, which are not allowed in production');
  }
  if (!c.DOCUMENTS_LOCAL_KEY_B64) throw new Error('DOCUMENTS_LOCAL_KEY_B64 is required with local storage');
  return { storage: localStorage(c.DOCUMENTS_LOCAL_DIR, Buffer.from(c.DOCUMENTS_LOCAL_KEY_B64, 'base64')), scanner: fakeScanner, reader: createReader(c, onNotDeleted) };
}
