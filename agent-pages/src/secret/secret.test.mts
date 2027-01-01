import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, assert, it, vi } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import { type Endpoint, endpointOf, ofThisMachine, Programs, readSecret } from './secret.mts';

const KEY = 'lin_api_FAKE';
const folders: string[] = [];

/** Reads with the real programs of this machine, until `signal` interrupts it. */
const read = (
  from: Endpoint,
  setting?: Parameters<typeof readSecret>[2],
  signal?: AbortSignal,
): Promise<string> =>
  Effect.runPromise(
    Effect.provideService(readSecret(from, 'A_KEY', setting), Programs, ofThisMachine),
    { signal },
  );

afterEach(() => {
  vi.unstubAllEnvs();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true });
});

/** A program in the place of `bin/secret`, which notes its pid, arguments and environment and then does `then`. */
function program(then: string) {
  const folder = mkdtempSync(join(tmpdir(), 'secret-test-'));
  folders.push(folder);
  const [path, calls] = ['secret', 'calls'].map((name) => join(folder, name));
  writeFileSync(path, `#!/bin/sh\n{ echo "pid: $$ args: $*"; env; } > '${calls}'\n${then}\n`, {
    mode: 0o755,
  });
  return {
    from: { url: 'http://127.0.0.1:9/', program: path },
    call: () => readFileSync(calls, 'utf8'),
    hasRun: () => existsSync(calls) && readFileSync(calls, 'utf8').includes('PATH='),
  };
}

const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

it('another address brings its own program, and never the one with the real keys', async () => {
  vi.stubEnv('AGENT_PAGES_LINEAR_URL', 'http://127.0.0.1:9/');
  vi.stubEnv('AGENT_PAGES_LINEAR_SECRET', undefined);
  const real = 'https://linear.example/';
  const changed = endpointOf('LINEAR', real);
  assert.deepStrictEqual(changed, { url: 'http://127.0.0.1:9/', program: undefined });
  assert.strictEqual(await read(changed), '');
  vi.stubEnv('AGENT_PAGES_LINEAR_SECRET', '/tests/secret');
  assert.strictEqual(endpointOf('LINEAR', real).program, '/tests/secret');
  vi.stubEnv('AGENT_PAGES_LINEAR_URL', undefined);
  const checkout = join(import.meta.dirname, '..', '..', '..');
  assert.deepStrictEqual(endpointOf('LINEAR', real), {
    url: real,
    program: join(checkout, 'bin', 'secret'),
  });
});

it('the program gets only the name, and the variables of the caller beside those of the server', async () => {
  vi.stubEnv('PATH', '/usr/bin:/bin');
  const { from, call } = program(`echo ' ${KEY} '`);
  assert.strictEqual(await read(from, { env: { OP_CACHE: 'false' } }), KEY);
  assert.match(call(), /^pid: \d+ args: A_KEY$/m);
  assert.match(call(), /^PATH=\/usr\/bin:\/bin:\/opt\/homebrew\/bin:\/usr\/local\/bin$/m);
  assert.match(call(), /^OP_CACHE=false$/m);
  assert.isFalse(call().includes(KEY));
  assert.isFalse(JSON.stringify(process.env).includes(KEY));
});

it('a program that fails gives nothing, whatever it printed', async () => {
  for (const then of [`echo ${KEY}; echo ${KEY} >&2; exit 1`, `echo ${KEY}; kill -9 $$`]) {
    assert.strictEqual(await read(program(then).from), '');
  }
  assert.strictEqual(await read({ url: '', program: '/nowhere/secret' }), '');
});

const pidIn = (call: string) => Number(/^pid: (\d+)/.exec(call)![1]);

it('a caller that is interrupted stops waiting at once, and the program gets SIGTERM', async () => {
  const { from, call, hasRun } = program(
    `trap 'echo ended > "$0.ended"; exit' TERM; while :; do sleep 0.05; done`,
  );
  const stop = new AbortController();
  const key = read(from, { killSignal: 'SIGKILL' }, stop.signal);
  await vi.waitUntil(hasRun);
  const pid = pidIn(call());
  assert.isTrue(isAlive(pid));
  stop.abort();
  const end = await key.catch(String);
  assert.isFalse(end.includes(KEY));
  await vi.waitUntil(() => !isAlive(pid));
  assert.isTrue(existsSync(`${from.program}.ended`));
});

it('a program that hangs is ended after 10 seconds, with the signal of the caller', async () => {
  const { from, call } = program(`trap '' TERM; echo ${KEY}; while :; do sleep 0.05; done`);
  const start = performance.now();
  assert.strictEqual(await read(from, { killSignal: 'SIGKILL' }), '');
  assert.isAbove(performance.now() - start, 9_000);
  assert.isFalse(isAlive(pidIn(call())));
}, 15_000);
