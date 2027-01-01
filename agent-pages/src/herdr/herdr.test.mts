import { assert, describe, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import { type Answer, herdrBy, runProgram } from './herdr.mts';

describe('a program', () => {
  const run = (bin: string, args: string[], timeoutMs = 10_000) =>
    Effect.runPromise(runProgram(bin, args, { timeoutMs, killSignal: 'SIGTERM' }));

  it('gives its exit code, and none when it does not run or does not end in time', async () => {
    assert.deepStrictEqual(
      [
        await run('/bin/sh', ['-c', 'echo one; echo two >&2; exit 3']),
        await run('/bin/sleep', ['5'], 200),
        await run('/nowhere/hc', []),
      ],
      [
        { code: 3, stdout: 'one\n', stderr: 'two\n' },
        { code: null, stdout: '', stderr: '' },
        { code: null, stdout: '', stderr: '' },
      ],
    );
  });
});

describe('the terminal that the page started for a desk', () => {
  const live = (address: string, more: object) =>
    JSON.stringify({ address, state: 'live', labels: { 'ea.desk': 'd' }, ...more });
  const said = (stdout: string): Answer => ({ code: 0, stdout, stderr: '' });
  const started = (listed: string, terminals: Record<string, string>) => {
    const exec = async (_bin: string, [command, address]: string[]) =>
      said(command === 'ls' ? listed : terminals[address]);
    const found = herdrBy(exec, (name) => name).startedFor('d', 2);
    return Effect.runPromise(Effect.map(found, (t) => (t ? t.address : t)));
  };
  const two = '{"terminals":[{"address":"t1"},{"address":"t2"}]}';
  const after = (h: string) => ({ labels: { 'ea.handover': h } });

  it('is unknown as long as one of the listed ones is', async () => {
    const t2 = live('t2', after('2'));
    assert.deepStrictEqual(
      [
        await started(two, { t1: live('t1', after('1')), t2 }),
        await started(two, { t1: live('t1', after('1')), t2: live('t2', after('3')) }),
        await started(two, { t1: 'what?', t2 }),
        await started('{"terminals":[7]}', {}),
        await started('{"terminals":[]}', {}),
        await started('{}', {}),
      ],
      ['t2', null, undefined, undefined, null, undefined],
    );
  });
});

describe('the end of a terminal', () => {
  const endWith = async (code: number | null) => {
    const calls: string[] = [];
    const exec = async (_bin: string, [command]: string[]) => {
      calls.push(command);
      return { code: command === 'get' ? code : 0, stdout: '', stderr: '' };
    };
    const hasEnded = await Effect.runPromise(herdrBy(exec, (name) => name).end('t1', 0));
    return [hasEnded, ...calls];
  };

  it('is sure only once Herdr says that the terminal is gone', async () => {
    assert.deepStrictEqual(
      [await endWith(3), await endWith(null)],
      [
        [true, 'kill', 'get', 'rm'],
        [false, 'kill', 'get'],
      ],
    );
  });
});
