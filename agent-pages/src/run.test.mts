import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';

/** Starts a process that runs `command`, an expression. It says `ready` on stderr once it waits. */
function start(command: string) {
  const program = `
    import * as Effect from 'effect/Effect';
    import { print, runCommand } from ${JSON.stringify(join(import.meta.dirname, 'run.mts'))};
    const ready = Effect.sync(() => console.error('ready'));
    runCommand('shop', ${command});
  `;
  const child = spawn(process.execPath, ['--input-type=module-typescript', '--eval', program]);
  const said = { stdout: '', stderr: '' };
  child.stdout.on('data', (data) => {
    said.stdout += data;
  });
  child.stderr.on('data', (data) => {
    said.stderr += data;
  });
  const ended = once(child, 'close').then(([code, signal]) => ({ code, signal, ...said }));
  return { child, ended };
}

test('the number of a command is the exit code, after all of its output', async () => {
  const { ended } = start(`Effect.sync(() => { console.log('x'.repeat(300_000)); return 3; })`);
  const { code, stdout } = await ended;
  expect([code, stdout.length]).toEqual([3, 300_001]);
});

test('a failure is told by the name of the command', async () => {
  const { ended } = start(`Effect.fail(new Error('no such desk'))`);
  expect(await ended).toEqual({
    code: 1,
    signal: null,
    stdout: '',
    stderr: 'shop: no such desk\n',
  });
});

test('a command that can never go on does not end as if it had worked', async () => {
  const { ended } = start(`Effect.never`);
  expect((await ended).code).toBe(1);
});

test('a fault in the code is told with its place, and as text when it is no error', async () => {
  const typo = await start(`Effect.sync(() => null.price)`).ended;
  expect(typo.code).toBe(1);
  expect(typo.stderr).toMatch(/^shop: TypeError: .*price.*\n +at /);
  for (const thrown of ['null', `'closed'`]) {
    const { code, stderr } = await start(`Effect.sync(() => { throw ${thrown}; })`).ended;
    expect([code, stderr]).toEqual([1, `shop: ${thrown.replaceAll("'", '')}\n`]);
  }
});

test('a command goes on from a print once all of it is out', async () => {
  const { ended } = start(`print('x'.repeat(300_000)).pipe(
    Effect.andThen(Effect.sync(() => process.exit(0))),
  )`);
  expect((await ended).stdout.length).toBe(300_001);
});

test('a stopped command that cannot give back what it holds says so', async () => {
  const { child, ended } = start(`Effect.andThen(ready, Effect.sleep(60_000)).pipe(
    Effect.as(0),
    Effect.ensuring(Effect.die('the desk is still locked')),
  )`);
  await once(child.stderr, 'data');
  child.kill('SIGTERM');
  const { code, stderr } = await ended;
  expect([code, stderr]).toEqual([1, 'ready\nshop: the desk is still locked\n']);
});

test('a signal ends a command once it gave back what it holds', async () => {
  const { child, ended } = start(`Effect.andThen(ready, Effect.sleep(60_000)).pipe(
    Effect.as(0),
    Effect.ensuring(Effect.andThen(Effect.sleep(50), Effect.sync(() => console.error('given back')))),
  )`);
  await once(child.stderr, 'data');
  child.kill('SIGTERM');
  expect(await ended).toEqual({
    code: 143,
    signal: null,
    stdout: '',
    stderr: 'ready\ngiven back\n',
  });
});

test('a signal while the command starts does not end it half way', async () => {
  const { child, ended } = start(`Effect.uninterruptible(Effect.sync(() => {
    console.error('ready');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }).pipe(Effect.andThen(print('whole')))).pipe(Effect.andThen(Effect.sleep(60_000)), Effect.as(0))`);
  await once(child.stderr, 'data');
  child.kill('SIGTERM');
  expect(await ended).toEqual({ code: 143, signal: null, stdout: 'whole\n', stderr: 'ready\n' });
});

test('a reader that left is no fault of the command', async () => {
  const { child, ended } = start(`Effect.sleep(100).pipe(
    Effect.andThen(Effect.forEach(Array(20).fill('line'), print)),
    Effect.andThen(Effect.sleep(50)),
    Effect.as(0),
  )`);
  child.stdout.destroy();
  expect(await ended).toEqual({ code: 0, signal: null, stdout: '', stderr: '' });
});
