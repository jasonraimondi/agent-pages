import { assert, it } from '@effect/vitest';
import { afterFailure, afterNews, Fault, type GoodNews, isHeld, type Problem } from './problem.mts';

const NOW = 1_000_000;
const MINUTE = 60_000;
const problems: [string, Problem | null][] = [
  ['none', null],
  ['silent', { kind: 'silent', until: NOW + 1 }],
  ['silent, time to try', { kind: 'silent', until: NOW }],
  ['paused', { kind: 'paused', until: NOW + 1 }],
  ['pause over', { kind: 'paused', until: NOW }],
  ['refused', { kind: 'refused' }],
  ['unreadable', { kind: 'unreadable' }],
];
const news: GoodNews[] = ['ticketsRead', 'teamsRead', 'keyFound', 'keyChecked'];

it('each pair of a problem and good news is decided, and whether Linear can be asked', () => {
  const grid = problems.map(([name, problem]) => {
    const after = news.map((each) => afterNews(problem, each, NOW)?.kind ?? 'none');
    return `${name}: ${after.join(' ')}, ${isHeld(problem, NOW) ? 'held' : 'free'}`;
  });
  assert.deepStrictEqual(grid, [
    'none: none none none none, free',
    'silent: none none silent none, free',
    'silent, time to try: none none silent none, free',
    'paused: none paused paused paused, held',
    'pause over: none paused paused none, free',
    'refused: none refused refused none, held',
    'unreadable: none unreadable none none, held',
  ]);
});

it('a failure takes the place of any problem, and waits longer after each in a row', () => {
  const waits = [0, 1, 2, 3, 4, 50].map((failures) =>
    afterFailure(new Fault({ kind: 'silent' }), failures, NOW),
  );
  assert.deepStrictEqual(
    waits,
    [2, 4, 8, 15, 15, 15].map((minutes) => ({ kind: 'silent', until: NOW + minutes * MINUTE })),
  );
  assert.deepStrictEqual(afterFailure(new Fault({ kind: 'paused', until: NOW + 7 }), 3, NOW), {
    kind: 'paused',
    until: NOW + 7,
  });
  assert.deepStrictEqual(afterFailure(new Fault({ kind: 'refused' }), 0, NOW), { kind: 'refused' });
  assert.deepStrictEqual(afterFailure(new Fault({ kind: 'unreadable' }), 0, NOW), {
    kind: 'unreadable',
  });
  assert.deepStrictEqual(afterFailure(new TypeError('the key is in here'), 0, NOW), {
    kind: 'silent',
    until: NOW + 2 * MINUTE,
  });
});
