import { assert, it } from '@effect/vitest';
import { moveOffer, type Offer } from './moves.mts';

const olds: Offer['old'][] = ['runs', 'gone', 'unclear'];
const watches: Offer['watch'][] = ['yes', 'no', 'unclear'];
const starts: Offer['start'][] = ['none', 'asked', 'known'];
const freshes: Offer['fresh'][] = ['lives', 'gone', 'unclear'];

const SHORT: Record<string, string> = {
  'the fresh EA was not ready within 10 minutes': 'slow',
  'the fresh EA closed before it was ready': 'closed',
  'your EA stopped before it was done': 'stopped',
  'both EAs closed before it was done': 'lost',
};

function nextOf(offer: Offer): string {
  const move = moveOffer(offer);
  if (move.kind === 'keep') return '-';
  if (move.kind === 'start the fresh EA') return 'start';
  return SHORT[move.why] + (move.lost ? '!' : '');
}

it('an offer goes on as listed, and stays where nothing is listed', () => {
  const grid = olds.flatMap((old) =>
    watches.map((watch) => {
      const cells = [false, true].map((isLate) =>
        starts.map((start) =>
          freshes.map((fresh) => nextOf({ old, watch, fresh, start, isLate })).join(' '),
        ),
      );
      return `${old}, watch ${watch}: ${cells.map((all) => all.join(' | ')).join(' || ')}`;
    }),
  );
  // In time || late. In each: no start yet | asked for | its terminal known. In each: the fresh EA lives, is gone, is unclear.
  const lost = '- lost! - | - lost! - | - lost! - || - lost! - | - lost! - | - lost! -';
  const nothing = '- - - | - - - | - - - || - - - | - - - | - - -';
  assert.deepStrictEqual(grid, [
    'runs, watch yes: - start - | - start - | - closed - || - start - | slow slow slow | slow slow slow',
    'runs, watch no: - - - | - - - | - - - || - stopped - | - stopped - | - stopped -',
    `runs, watch unclear: ${nothing}`,
    `gone, watch yes: ${lost}`,
    `gone, watch no: ${lost}`,
    `gone, watch unclear: ${lost}`,
    `unclear, watch yes: ${nothing}`,
    `unclear, watch no: ${nothing}`,
    `unclear, watch unclear: ${nothing}`,
  ]);
});
