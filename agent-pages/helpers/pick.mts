// Which helper gets a piece of work: by the table, his yes, what is left of each plan, and the places on it.
import { tenantKey, tenantName } from '../tenant.mts';
import { hasYes } from './consent.mts';
import { type Limit, readLimit } from './limits.mts';
import { MOST_ON_A_PLAN, runningOn } from './runs.mts';
import { type Builder, type Choice, choicesFor, FAMILIES, type Family, type Kind, unableTo } from './table.mts';

/** With less than this left of a plan, in percent, the next choice gets the work. */
const LOW = 15;

export type Pick = Choice & {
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
  const needsYes = vendor !== 'anthropic' && !hasYes(tenantKey(tenant), vendor);
  return unableTo(family, kind) ?? (needsYes ? `there is no yes of the user for ${vendor} in ${tenantName(tenant)} (ea-helper allow)` : undefined);
}

/** A run that waits for a place looks again and again, and asks the tools only this often. */
const FRESH_MS = 5 * 60_000;

export class Limits {
  #read = new Map<Family, { at: number; limit: Promise<Limit> }>();

  of(family: Family): Promise<Limit> {
    const last = this.#read.get(family);
    if (last && Date.now() - last.at < FRESH_MS) return last.limit;
    const limit = readLimit(family);
    this.#read.set(family, { at: Date.now(), limit });
    return limit;
  }
}

const PLACES = ['first', 'second', 'third', 'fourth'];

/** Throws with the reason of each choice when nobody may have the work. */
export async function pick({ tenant, kind, builtBy, named }: Work, limits: Limits, dirs: string[]): Promise<Pick> {
  const [claude, gpt] = named ? [] : await Promise.all([limits.of('claude'), limits.of('gpt')]);
  const weekOf = (limit: Limit | undefined) => (limit?.left === null ? undefined : limit?.week ?? limit?.left);
  const table = named ? [named] : choicesFor(kind, builtBy, (family) => weekOf(family === 'claude' ? claude : gpt));
  const looked = await Promise.all(table.map(async (choice, i) => {
    const refusal = refusalOf(choice.family, kind, tenant);
    if (refusal) return { choice, i, why: refusal, isKnown: true, isFull: false, state: '' };
    const limit = await limits.of(choice.family);
    const state = limit.left === null ? `what is left of its plan is not known (${limit.why})` : `${limit.left}% of its plan is left`;
    const isLow = limit.left !== null && (named ? limit.left <= 0 : limit.left < LOW);
    const isFull = runningOn(dirs, choice.family).length >= MOST_ON_A_PLAN;
    return { choice, i, state, isFull, isKnown: limit.left !== null, ...(isLow && { why: limit.resets ? `${state}, until ${limit.resets}` : state }) };
  }));
  const free = looked.filter(({ why }) => !why).sort((a, b) => Number(a.isFull) - Number(b.isFull) || Number(b.isKnown) - Number(a.isKnown));
  const best = free[0];
  if (!best) throw new Error(`nobody may have this work now:\n${looked.map(({ choice, why }) => `${choice.family}: ${why}`).join('\n')}`);
  const busy = `${MOST_ON_A_PLAN} helpers run on its plan, the most at once`;
  return {
    ...best.choice,
    reason: `${named ? 'named for this work' : `${PLACES[best.i]} choice for ${kind}`}, and ${best.state}${best.isFull ? `, but ${busy}` : ''}`,
    ...(best.isFull && { waits: true as const }),
    others: looked.filter((other) => other !== best).map(({ choice, why, isFull, isKnown, state }) => {
      const reason = why ?? (isFull ? busy : isKnown ? undefined : state);
      return { ...choice, ...(reason && { why: reason }) };
    }),
  };
}
