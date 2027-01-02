import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let folder: string;

export async function globalSetup() {
  const { buildPages } = await import('../agent-pages/build.ts');
  folder = mkdtempSync(join(tmpdir(), 'pages-build-'));
  process.env.AGENT_PAGES_TEST_ROOT = join(import.meta.dirname, '..');
  process.env.AGENT_PAGES_TEST_DIST = folder;
  try {
    await buildPages(folder);
  } catch (error) {
    globalTeardown();
    throw error;
  }
}

export function globalTeardown() {
  rmSync(folder, { recursive: true, force: true });
}
