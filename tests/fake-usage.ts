import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';

export function fakeUsage(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'usage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const command = join(dir, 'openusage');
  const limit = { kind: 'consumption', limit: 100, utilization: 0.42, windowSeconds: 18000 };
  const data = {
    schema: 'openusage.limits.v2',
    providers: {
      'codex@12345678': {
        displayName: 'reader@example.com', plan: 'private', fetchedAt: '2020-03-15T12:00:00Z',
        resources: {
          session: limit,
          weekly: { ...limit, utilization: 0.81, windowSeconds: 604800, resetsAt: '2099-06-01T00:00:00Z' },
          spark: { ...limit, utilization: 1, resetsAt: '2020-03-16T12:00:00Z' },
        },
      },
    },
  };
  writeFileSync(command, `#!/bin/sh\necho '${JSON.stringify(data)}'\n`, { mode: 0o700 });
  return { AGENT_PAGES_OPENUSAGE: command };
}
