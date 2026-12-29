/** Runs every service locally, restarting each when its files change. */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SERVICE_NAMES } from './services.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const children = SERVICE_NAMES.map((name) => {
  const child = spawn(
    process.execPath,
    // The document reader's settings, if there are any: see docs/setup/azure-reader.md.
    [`--env-file=services/${name}/.env`, ...(name === 'documents' ? ['--env-file-if-exists=.dev/azure.env'] : []), '--watch', `services/${name}/src/main.ts`],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const prefix = `[${name}]`.padEnd(11);
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) if (line) process.stdout.write(`${prefix} ${line}\n`);
    });
  }
  return child;
});

const stop = () => {
  for (const c of children) c.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
