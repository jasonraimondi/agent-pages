import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { assert, describe, it, onTestFinished } from '@effect/vitest';
import { setUp } from '../../../tests/ea-harness.mts';

const MINUTE = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

type Desk = ReturnType<typeof setUp>;
const desk = () => setUp({ after: onTestFinished } as unknown as TestContext);

const SILENT = { code: null, stdout: '', stderr: '' };

/** The terminal that the page started for the desk, `minutes` ago. */
function own({ dir, id, terminals }: Desk, minutes: number, state: string | null, program: string) {
  const labels = { 'ea.desk': id, 'ea.by': 'page' };
  terminals.set('t1', { address: 't1', status: state ? { state } : null, program, labels });
  const at = ago(minutes * MINUTE);
  writeFileSync(join(dir, 'ea.json'), JSON.stringify({ at, terminal: 't1' }));
}

/** What the page says of a desk, whether it offers a start, and whether a start then runs anything. */
async function startOn(prepare: (set: Desk) => unknown): Promise<string> {
  const set = desk();
  await prepare(set);
  const launcher = set.make();
  const { state, canStart } = await launcher.look(set.id);
  await launcher.start(set.id);
  return `${state}, ${canStart ? 'can' : 'cannot'} be asked, ${set.herdr.runs().length ? 'starts' : 'starts nothing'}`;
}

describe('a start', () => {
  it('runs an EA only where none is open or can be', async () => {
    const isUp = (set: Desk) => {
      writeFileSync(
        join(set.dir, 'ea.json'),
        JSON.stringify({ at: ago(5 * MINUTE), terminal: 't1', upAt: ago(4 * MINUTE) }),
      );
    };
    const desks: Record<string, (set: Desk) => unknown> = {
      'no EA yet': () => {},
      'an EA waits': ({ waitIn }) => waitIn('t1'),
      'an EA waits and Herdr is silent': ({ waitIn, herdr }) => {
        waitIn('t1');
        herdr.instead = () => SILENT;
      },
      'Herdr is silent': ({ herdr }) => {
        herdr.instead = () => SILENT;
      },
      'a shell, for a moment': (set) => own(set, 0.5, null, 'zsh'),
      'a shell, for too long': (set) => own(set, 1.5, null, 'zsh'),
      'started just now': (set) => own(set, 1, 'working', 'claude'),
      'started long ago': (set) => own(set, 3, 'working', 'claude'),
      'on a prompt': (set) => own(set, 1, 'blocked', 'claude'),
      'on an error': (set) => own(set, 1, 'error', 'claude'),
      'works after it waited': (set) => {
        own(set, 5, 'working', 'claude');
        isUp(set);
      },
      'idle after it waited': (set) => {
        own(set, 5, 'idle', 'claude');
        isUp(set);
      },
      'ended after it waited': isUp,
      'ended before it waited': ({ dir }) =>
        writeFileSync(join(dir, 'ea.json'), JSON.stringify({ at: ago(MINUTE), terminal: 't1' })),
      'no trust in the folder': ({ trust }) => trust({}),
      'a damaged handover': ({ dir }) => writeFileSync(join(dir, 'handover.json'), '{"h":'),
    };
    const grid = [];
    for (const [what, prepare] of Object.entries(desks)) {
      grid.push(`${what}: ${await startOn(prepare)}`);
    }
    assert.deepStrictEqual(grid, [
      'no EA yet: none, can be asked, starts',
      'an EA waits: waiting, cannot be asked, starts nothing',
      'an EA waits and Herdr is silent: waiting, cannot be asked, starts nothing',
      'Herdr is silent: unknown, can be asked, starts nothing',
      'a shell, for a moment: starting, cannot be asked, starts nothing',
      'a shell, for too long: stuck, cannot be asked, starts nothing',
      'started just now: starting, cannot be asked, starts nothing',
      'started long ago: stuck, cannot be asked, starts nothing',
      'on a prompt: stuck, cannot be asked, starts nothing',
      'on an error: stuck, cannot be asked, starts nothing',
      'works after it waited: working, cannot be asked, starts nothing',
      'idle after it waited: stuck, cannot be asked, starts nothing',
      'ended after it waited: none, can be asked, starts',
      'ended before it waited: failed, can be asked, starts',
      'no trust in the folder: refused, cannot be asked, starts nothing',
      'a damaged handover: refused, cannot be asked, starts nothing',
    ]);
  });

  it('is on the disk before Herdr is asked to run it', async () => {
    const { dir, herdr, make, id } = desk();
    const before: string[][] = [];
    herdr.instead = ([command]) => {
      if (command === 'run') {
        before.push(Object.keys(JSON.parse(readFileSync(join(dir, 'ea.json'), 'utf8'))));
      }
      return undefined;
    };
    await make().start(id);
    assert.deepStrictEqual(before, [['at']]);
  });

  it('takes an answer of Herdr that it cannot read for an EA that can be open', async () => {
    const answers: Record<string, [number | null, unknown]> = {
      'no such terminal': [3, ''],
      finished: [0, { address: 't5', state: 'finished' }],
      'finished, without an address': [0, { state: 'finished' }],
      'live, and says nothing of itself': [0, { address: 't5', state: 'live' }],
      'live, at the shell': [0, { address: 't5', state: 'live', foreground: { name: 'zsh' } }],
      'another state': [0, { address: 't5', state: 'starting' }],
      'a list': [0, []],
      'no JSON': [0, 'what?'],
      'nothing, and no end': [null, ''],
      'another failure': [1, ''],
    };
    const grid = [];
    for (const [what, [code, answer]] of Object.entries(answers)) {
      const stdout = typeof answer === 'string' ? answer : JSON.stringify(answer);
      const said = await startOn((set) => {
        set.desk.agentPane = set.pane('t5');
        set.herdr.instead = ([command]) =>
          command === 'get' ? { code, stdout, stderr: '' } : undefined;
      });
      grid.push(`${what}: ${said}`);
    }
    const unknown = 'unknown, can be asked, starts nothing';
    assert.deepStrictEqual(grid, [
      'no such terminal: none, can be asked, starts',
      'finished: none, can be asked, starts',
      `finished, without an address: ${unknown}`,
      `live, and says nothing of itself: ${unknown}`,
      'live, at the shell: none, can be asked, starts',
      `another state: ${unknown}`,
      `a list: ${unknown}`,
      `no JSON: ${unknown}`,
      `nothing, and no end: ${unknown}`,
      `another failure: ${unknown}`,
    ]);
  });
});
