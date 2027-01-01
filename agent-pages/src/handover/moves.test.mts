import { assert, it } from '@effect/vitest';
import { moveOffer, type Offer } from './moves.mts';

const olds: Offer['old'][] = ['runs', 'gone', 'unclear'];
const watches: Offer['watch'][] = ['yes', 'no', 'unclear'];
const starts: Offer['start'][] = ['none', 'asked', 'known'];
const freshes: Offer['fresh'][] = ['lives', 'gone', 'unclear'];
const ages: Offer['age'][] = ['in time', 'late', 'over'];

const SHORT: Record<string, string> = {
  'the fresh EA was not ready within 10 minutes': 'slow',
  'the fresh EA closed before it was ready': 'closed',
  'your EA stopped before it was done': 'stopped',
  'both EAs closed before it was done': 'lost',
  'no fresh EA took the desk within an hour': 'hour',
};

function nextOf(offer: Offer): string {
  const move = moveOffer(offer);
  if (move.kind === 'keep') return '-';
  if (move.kind === 'start the fresh EA') return 'start';
  return SHORT[move.why] + (move.lost ? '!' : '');
}

it('an offer goes on as listed, stays where nothing is listed, and never stays for more than an hour', () => {
  const grid = olds.flatMap((old) =>
    watches.map((watch) => {
      const cells = ages.map((age) =>
        starts.map((start) =>
          freshes.map((fresh) => nextOf({ old, watch, fresh, start, age })).join(' '),
        ),
      );
      return `${old}, watch ${watch}: ${cells.map((all) => all.join(' | ')).join(' || ')}`;
    }),
  );
  // In time || late || over. In each: no start yet | asked for | its terminal known. In each: the fresh EA lives, is gone, is unclear.
  const lost = '- lost! - | - lost! - | - lost! -';
  const over = 'hour! lost! hour! | hour! lost! hour! | hour! lost! hour!';
  const nothing = '- - - | - - - | - - -';
  const hour = 'hour hour hour | hour hour hour | hour hour hour';
  assert.deepStrictEqual(grid, [
    'runs, watch yes: - start - | - start - | - closed - || - start - | slow slow slow | slow slow slow || hour start hour | slow slow slow | slow slow slow',
    'runs, watch no: - - - | - - - | - - - || - stopped - | - stopped - | - stopped - || hour stopped hour | hour stopped hour | hour stopped hour',
    `runs, watch unclear: ${nothing} || ${nothing} || ${hour}`,
    `gone, watch yes: ${lost} || ${lost} || ${over}`,
    `gone, watch no: ${lost} || ${lost} || ${over}`,
    `gone, watch unclear: ${lost} || ${lost} || ${over}`,
    `unclear, watch yes: ${nothing} || ${nothing} || ${hour}`,
    `unclear, watch no: ${nothing} || ${nothing} || ${hour}`,
    `unclear, watch unclear: ${nothing} || ${nothing} || ${hour}`,
  ]);
});
