import { execFileSync } from 'node:child_process';
import * as Effect from 'effect/Effect';
import { expect, test } from 'vite-plus/test';

const program = `
  import * as Effect from 'effect/Effect';
  const greet = (name: string): Effect.Effect<string> => Effect.succeed('hello ' + name);
  console.log(await Effect.runPromise(greet('node')));
`;

test('Effect runs in Vitest, and in Node that takes the types out of TypeScript itself', async () => {
  expect(await Effect.runPromise(Effect.succeed('hello vitest'))).toBe('hello vitest');
  const output = execFileSync(
    process.execPath,
    ['--input-type=module-typescript', '--eval', program],
    { encoding: 'utf8' },
  );
  expect(output).toBe('hello node\n');
});
