import * as Effect from 'effect/Effect';
import { tenantKey, tenantName } from '../../tenant.ts';
import { hasYes } from './consent.ts';
import type { Left, LeftOf } from './plans.ts';
import { runningOn } from './runs.ts';
import {
  type Builder,
  type Choice,
  choicesFor,
  FAMILIES,
  type Family,
  type Kind,
  MOST_ON_A_PLAN,
  unableTo,
} from './table.ts';

/** With less than this left of a plan, in percent, the next choice gets the work. */
const LOW = 15;

type Pick = Choice & {
  reason: string;
  /** Set when each place on the plan is taken, so that a run waits for one. */
  waits?: true;
  /** The rest of the table for this work, and why one of them cannot get it now. */
  others: (Choice & { why?: string })[];
};
type Work = {
  tenant: string;
  kind: Kind;
  builtBy?: Builder;
  /** What the user or the EA named in place of the table. */
  named?: Choice;
};

/** Why a family may not work in a repository at all, whoever asks for it. */
export function refusalOf(family: Family, kind: Kind, tenant: string): string | undefined {
  const { vendor } = FAMILIES[family];
  const unable = unableTo(family, kind);
  if (unable || vendor === 'anthropic' || hasYes(tenantKey(tenant), vendor)) return unable;
  return `there is no yes of the user for ${vendor} in ${tenantName(tenant)} (ea-helper allow)`;
}

const weekOf = (plan: Left) => (plan.left === null ? undefined : plan.week);

/** A review goes to the family of the builder only when no other can do it, and to Claude in `agy` last. */
function lastness(family: Family, kind: Kind, builtBy: Builder | undefined): number {
  if (kind !== 'review') return 0;
  return family === 'claude-in-agy' ? 2 : family === builtBy ? 1 : 0;
}

const PLACES = ['first', 'second', 'third', 'fourth'];

/** Fails with the reason of each choice when nobody may have the work. */
export const pick = Effect.fnUntraced(function* (
  { tenant, kind, builtBy, named }: Work,
  leftOf: LeftOf,
  dirs: string[],
) {
  const look = Effect.fnUntraced(function* (choice: Choice, place: number) {
    const refusal = refusalOf(choice.family, kind, tenant);
    if (refusal) return { choice, place, why: refusal, isKnown: true, isFull: false, state: '' };
    const plan = yield* leftOf(choice.family, choice.model);
    const isFull = runningOn(dirs, choice.family).length >= MOST_ON_A_PLAN;
    if (plan.left === null) {
      const state = `what is left of its plan is not known (${plan.why})`;
      return { choice, place, isKnown: false, isFull, state };
    }
    const state = `${plan.left}% of its plan is left`;
    const isLow = named ? plan.left <= 0 : plan.left < LOW;
    const why = plan.resets ? `${state}, until ${plan.resets}` : state;
    return { choice, place, isKnown: true, isFull, state, ...(isLow && { why }) };
  });
  const table = named
    ? [named]
    : choicesFor(kind, builtBy, {
        claude: weekOf(yield* leftOf('claude')),
        gpt: weekOf(yield* leftOf('gpt')),
      });
  const looked = yield* Effect.forEach(table, look);
  const [best] = looked
    .filter(({ why }) => !why)
    .sort(
      (a, b) =>
        lastness(a.choice.family, kind, builtBy) - lastness(b.choice.family, kind, builtBy) ||
        Number(a.isFull) - Number(b.isFull) ||
        Number(b.isKnown) - Number(a.isKnown),
    );
  if (!best) {
    const reasons = looked.map(({ choice, why }) => `${choice.family}: ${why}`).join('\n');
    return yield* Effect.fail(new Error(`nobody may have this work now:\n${reasons}`));
  }
  const busy = `${MOST_ON_A_PLAN} helpers run on its plan, the most at once`;
  const by = named ? 'named for this work' : `${PLACES[best.place]} choice for ${kind}`;
  return {
    ...best.choice,
    reason: `${by}, and ${best.state}${best.isFull ? `, but ${busy}` : ''}`,
    ...(best.isFull && { waits: true }),
    others: looked
      .filter((other) => other !== best)
      .map(({ choice, why, isFull, isKnown, state }) => {
        const reason = why ?? (isFull ? busy : isKnown ? undefined : state);
        return { ...choice, ...(reason && { why: reason }) };
      }),
  } satisfies Pick;
});
