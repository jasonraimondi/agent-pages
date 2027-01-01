import { OVER, SHELLS, type Terminal } from '../herdr/herdr.mts';

/** How long a handover waits for its next step before it is called off. */
export const STEP_MS = 10 * 60_000;
/** How long a desk can stay without an EA before its offer ends, whatever else is known. */
export const OFFER_MS = 60 * 60_000;
/** How long after a handover the next one can begin. */
export const REST_MS = 60 * 60_000;

/** Whether the EA that hands over still runs, as far as its process tells. */
type Old = 'runs' | 'gone' | 'unclear';

/** What is known of a handover that is offered. */
export type Offer = {
  old: Old;
  /** Whether the old EA waits for the outcome. */
  watch: 'yes' | 'no' | 'unclear';
  fresh: 'lives' | 'gone' | 'unclear';
  /** How far the start of the fresh EA has come. */
  start: 'none' | 'asked' | 'known';
  /** Since the last step: `late` after `STEP_MS`, and `over` after `OFFER_MS`. */
  age: 'in time' | 'late' | 'over';
};

export function ageOf(ms: number): Offer['age'] {
  if (ms > OFFER_MS) return 'over';
  return ms > STEP_MS ? 'late' : 'in time';
}

export type Move =
  | { kind: 'keep' }
  | { kind: 'start the fresh EA' }
  | { kind: 'call off'; why: string; lost?: true };

const KEEP: Move = { kind: 'keep' };
const callOff = (why: string, lost?: true): Move => ({
  kind: 'call off',
  why,
  ...(lost && { lost }),
});

/**
 * The next step of an offer. Nothing unclear starts an EA. Before the hour is over, time alone ends an offer only while
 * the old EA watches, or once the fresh one is surely gone. After it, an offer that has no other step ends.
 */
export function moveOffer(offer: Offer): Move {
  const move = stepOf(offer);
  return move.kind === 'keep' && offer.age === 'over'
    ? callOff('no fresh EA took the desk within an hour', offer.old === 'gone' || undefined)
    : move;
}

function stepOf({ old, watch, fresh, start, age }: Offer): Move {
  const isLate = age !== 'in time';
  if (old === 'gone' && fresh === 'gone') {
    return callOff('both EAs closed before it was done', true);
  }
  if (old !== 'runs') return KEEP;
  if (watch === 'yes') {
    if (start !== 'none' && isLate) {
      return callOff(`the fresh EA was not ready within ${STEP_MS / 60_000} minutes`);
    }
    if (fresh !== 'gone') return KEEP;
    return start === 'known'
      ? callOff('the fresh EA closed before it was ready')
      : { kind: 'start the fresh EA' };
  }
  return watch === 'no' && fresh === 'gone' && isLate
    ? callOff('your EA stopped before it was done')
    : KEEP;
}

/** What an old EA does, or undefined when it surely does nothing. */
export function busyWith({ status, program }: Terminal): string | undefined {
  if (status === 'working') return 'it is working. Wait until it is done';
  if (status === 'blocked') return 'it waits on a prompt. Answer it in Herdr on your Mac';
  if (status === null || !OVER.has(status)) return 'Herdr does not say what it does';
  return program === null || SHELLS.has(program)
    ? 'a shell is in front of it in its tab. Look at it in Herdr on your Mac'
    : undefined;
}
