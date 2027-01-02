import { assert, it } from '@effect/vitest';
import { shownOf } from './plans.ts';

const now = Date.parse('2026-04-01T12:00:00Z');
const later = now + 60_000;
const plan = (...limits: { name: string; used: number; resetsAt?: number }[]) => [
  { name: 'Claude', fetchedAt: now, limits },
];
const week = { name: 'Weekly', used: 0.5, resetsAt: later };

it('counts no window that has started again since it was read', () => {
  const session = { name: 'Session', used: 1, resetsAt: now - 1 };
  assert.equal(shownOf(plan(week, session), 'claude', undefined, now)?.left, 50);
});

it('knows nothing of a plan whose week is missing', () => {
  const session = { name: 'Session', used: 0.01, resetsAt: later };
  assert.equal(shownOf(plan(session), 'claude', undefined, now), undefined);
});

it('counts the window of a model only for that model', () => {
  const plans = plan(week, { name: 'Sonnet', used: 1, resetsAt: later });
  assert.equal(shownOf(plans, 'claude', 'sonnet:high', now)?.left, 0);
  assert.equal(shownOf(plans, 'claude', 'opus:high', now)?.left, 50);
  assert.equal(shownOf(plans, 'claude', undefined, now)?.left, 50);
});
