import { assert, it } from '@effect/vitest';
import { groupsNow } from './offspring.ts';

const listed = (pid: number, parent: number, group: number, isMarked = false) => ({
  pid,
  parent,
  group,
  isMarked,
});
const stranger = listed(900, 1, 900);

it('a helper has the groups of its children, of what lost its parent and of what has its mark', () => {
  const found = groupsNow(
    [
      listed(101, 1, 101, true),
      listed(203, 202, 203),
      listed(202, 100, 202),
      listed(100, 50, 100),
      listed(302, 1, 301),
      stranger,
    ],
    [100, 301],
  );
  assert.deepEqual(found, new Set([100, 101, 202, 203, 301]));
});

it('a group stays while it has a member, and its number is that of a stranger once it was empty', () => {
  const during = groupsNow([listed(302, 1, 301), stranger], [301]);
  assert.deepEqual(during, new Set([301]));
  const after = groupsNow([stranger], during);
  const reused = [listed(301, 1, 301), listed(303, 301, 303), stranger];
  assert.deepEqual(groupsNow(reused, after), new Set());
});
