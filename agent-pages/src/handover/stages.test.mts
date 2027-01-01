import { assert, it } from '@effect/vitest';
import { afterEvent, type Event, type Stage } from './stages.mts';

const stages: Stage[] = ['none', 'asked', 'offered', 'taken', 'called off'];
const events: Event[] = ['ask', 'offer', 'take', 'call off'];

it('one handover decides each pair of stage and event', () => {
  const grid = stages.map(
    (stage) => `${stage}: ${events.map((event) => afterEvent(stage, event)).join(', ')}`,
  );
  assert.deepStrictEqual(grid, [
    'none: asked, none, none, none',
    'asked: asked, offered, taken, called off',
    'offered: offered, offered, taken, called off',
    'taken: taken, taken, taken, taken',
    'called off: called off, called off, called off, called off',
  ]);
});
