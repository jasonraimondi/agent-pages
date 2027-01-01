import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, assert, it } from '@effect/vitest';
import { Effect } from 'effect';
import { incomingFrom, withAsked } from './asked.mts';
import { latestRound, writeAsked } from './files.mts';
import { afterEvent, type RoundEvent, type Stage } from './stages.mts';

const stages: Stage[] = ['open', 'submitted', 'aborted', 'closed', 'delivered'];
const events: RoundEvent[] = ['ask', 'save', 'submit', 'abort', 'close', 'claim'];

it('the table decides each pair of stage and event', () => {
  const grid = stages.map(
    (stage) => `${stage}: ${events.map((event) => afterEvent(stage, event) ?? '-').join(' ')}`,
  );
  assert.deepStrictEqual(grid, [
    'open: open open submitted aborted closed -',
    'submitted: - - - - - delivered',
    'aborted: - - - - - delivered',
    'closed: - - - - - delivered',
    'delivered: - - - - - -',
  ]);
});

const scratch = mkdtempSync(join(tmpdir(), 'rounds-files-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const ask = (id: string) =>
  incomingFrom({
    questions: [
      { id, question: `${id}?`, options: [{ label: 'Yes', recommended: true }, { label: 'No' }] },
    ],
  });

it.effect('of two servers that start the same round, the second joins that of the first', () =>
  Effect.gen(function* () {
    const dir = join(scratch, 'both');
    const first = withAsked(null, ask('gate'));
    const second = withAsked(null, ask('roof'));
    assert.strictEqual(yield* writeAsked(dir, first), true);
    assert.strictEqual(yield* writeAsked(dir, second), false);
    assert.strictEqual(
      yield* writeAsked(dir, withAsked(yield* latestRound(dir), ask('roof'))),
      true,
    );
    const round = yield* latestRound(dir);
    assert.deepStrictEqual([round?.n, round?.questions.map(({ id }) => id)], [1, ['gate', 'roof']]);
  }),
);

it.effect('a new round removes what killed processes left unfinished, and nothing else', () =>
  Effect.gen(function* () {
    const dir = join(scratch, 'drafts');
    mkdirSync(join(dir, 'rounds'), { recursive: true });
    const others = ['notes.99999999.1.tmp', `1.json.${process.ppid}.1.tmp`];
    for (const name of ['1.json.99999999.1.tmp', '1.delivered.99999999.2.tmp', ...others]) {
      writeFileSync(join(dir, 'rounds', name), '');
    }
    yield* writeAsked(dir, withAsked(null, ask('gate')));
    assert.sameMembers(readdirSync(join(dir, 'rounds')), ['1.json', ...others]);
  }),
);
