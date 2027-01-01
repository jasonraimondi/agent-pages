import { assert, it } from '@effect/vitest';
import { Effect } from 'effect';
import { TestClock } from 'effect/testing';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseUsage, readUsage, sharedUsage } from './usage.ts';

const fetchedAt = '2026-04-01T00:00:00Z';
const weekly = { kind: 'consumption', limit: 100, utilization: 0.25 };
const resources = {
  weekly,
  session: { ...weekly, resetsAt: 'broken' },
  credits: { kind: 'balance' },
  rateLimitResets: { kind: 'consumption', used: 3 },
  'secret@example.com': weekly,
};
const providers = { codex: null, 'claude@abcdefgh': { fetchedAt, resources } };
const output = JSON.stringify({ schema: 'openusage.limits.v2', providers });
const plans = [
  { name: 'Claude', fetchedAt: Date.parse(fetchedAt), limits: [{ name: 'Weekly', used: 0.25 }] },
];

it('keeps only known bounded limits of readable accounts', () => {
  assert.deepEqual(parseUsage(output), plans);
});
for (const bad of [
  '{',
  JSON.stringify({ schema: 'future', providers }),
  '{"schema":"openusage.limits.v2","providers":null}',
]) {
  it('drops unreadable output ' + bad.slice(0, 20), () => {
    assert.deepEqual(parseUsage(bad), []);
  });
}

it.effect('shares even an empty reading until the next minute', () =>
  Effect.gen(function* () {
    let calls = 0;
    const usage = yield* sharedUsage(Effect.sync(() => (++calls === 1 ? [] : plans)));
    assert.deepEqual(yield* Effect.all([usage, usage], { concurrency: 'unbounded' }), [[], []]);
    yield* TestClock.adjust(59999);
    assert.deepEqual(yield* usage, []);
    yield* TestClock.adjust(1);
    assert.deepEqual(yield* usage, plans);
    assert.equal(calls, 2);
  }),
);

for (const [name, script] of Object.entries({
  missing: '',
  empty: 'exit 4',
  timeout: 'exec /bin/sleep 10',
  success: 'exit 0',
})) {
  it(
    'reads the command with ' + name,
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'usage-'));
      try {
        const program = join(dir, 'usage');
        if (script)
          writeFileSync(program, `#!/bin/sh\necho '${output}'\n${script}\n`, { mode: 0o700 });
        assert.deepEqual(
          await Effect.runPromise(readUsage(program)),
          name === 'success' ? plans : [],
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    5000,
  );
}
