import * as Data from 'effect/Data';
import * as Effect from 'effect/Effect';
import { eaOf } from '../../ea/memory.mts';
import { type Caller, isGone, type Place, placeOn, takerAfter } from './place.mts';
import {
  type Damaged,
  type Desk,
  endOf,
  isMarked,
  look,
  newestOf,
  setMark,
  settle,
} from './record.mts';
import { howToGoOn, howToHandOver, howToLeave, howToStop, lines, REFUSALS } from './texts.mts';

/** An agent wants to wait on a desk on which it may not act. */
export class NotItsDesk extends Data.TaggedError('NotItsDesk')<{ message: string }> {}

type Seen = { desk: Desk; place: Place };

const see = (dir: string, caller: Caller): Effect.Effect<Seen, Damaged> =>
  Effect.map(look(dir), (desk) => ({ desk, place: placeOn(desk, caller) }));

/** The file that keeps anyone from telling who has a desk, if there is one. */
export const damageOf = (dir: string) =>
  look(dir).pipe(
    Effect.as(undefined),
    Effect.catchTag('Damaged', ({ path }) => Effect.succeed(path)),
  );

/** The place of an agent, or `damaged` when nobody can tell. */
export const placeOf = (dir: string, caller: Caller): Effect.Effect<Place | 'damaged'> =>
  see(dir, caller).pipe(
    Effect.map(({ place }) => place),
    Effect.catchTag('Damaged', () => Effect.succeed('damaged' as const)),
  );

/** Why an agent may not act on a desk now, or undefined when it may. */
export const refusalFor = (dir: string, caller: Caller): Effect.Effect<string | undefined> =>
  see(dir, caller).pipe(
    Effect.map(({ place }) => REFUSALS[place]),
    Effect.catchTag('Damaged', ({ message }) => Effect.succeed(message)),
  );

const seeOrNull = (dir: string, caller: Caller) =>
  see(dir, caller).pipe(Effect.catchTag('Damaged', () => Effect.succeed(null)));

/** Takes the request to hand over, which only a `wait` of the EA that was measured gets, and one time only. */
export const claimHandover = Effect.fnUntraced(function* (dir: string, caller: Caller) {
  const seen = yield* seeOrNull(dir, caller);
  const hand = seen?.place === 'asked' && seen.desk.hand;
  if (!hand || !(yield* setMark(dir, hand.h, 'told'))) return null;
  return {
    handover: { askedAt: hand.askedAt, tokens: hand.tokens },
    howToAnswer: howToHandOver(dir, hand),
  };
});

/** Takes the desk for the fresh EA, unless it is not the one or came too late. */
export const takeDesk = Effect.fnUntraced(function* (
  dir: string,
  caller: Caller,
  terminal: string | undefined,
) {
  const seen = yield* seeOrNull(dir, caller);
  if (seen?.place !== 'taking') return;
  const to = caller.holder(terminal);
  yield* settle(dir, seen.desk.hand!, { outcome: 'taken', to });
});

/** The session that took a desk after its handover was called off, for the agent that was asked in it. Undefined for any other. */
export const takerFrom = Effect.fnUntraced(function* (dir: string, caller: Caller) {
  const { hand, end } = (yield* newestOf(dir)) ?? {};
  if (!hand || end?.outcome !== 'called off' || !caller.is(hand.from)) return undefined;
  return takerAfter(hand.from, eaOf(dir));
});

/** What a `wait` prints in place of a submission, once a handover has ended for the agent that waits. */
export const claimOutcome = Effect.fnUntraced(function* (dir: string, caller: Caller) {
  const seen = yield* seeOrNull(dir, caller);
  if (!seen) return null;
  const { hand, ends, ea } = seen.desk;
  if (seen.place === 'out') return { handover: { outcome: 'taken' }, howToAnswer: howToLeave };
  if (seen.place === 'stopped') {
    const { why = 'another EA took the desk' } = ends.find(({ h }) => caller.belongsTo(dir, h))!;
    return { handover: { outcome: 'called off', why }, howToAnswer: howToStop(why) };
  }
  const end = endOf(hand?.h, ends);
  if (!hand || end?.outcome !== 'called off' || !caller.is(hand.from)) return null;
  const taker = takerAfter(hand.from, ea);
  const isNews = taker || end.offered || isMarked(dir, end.h, 'told');
  if (!isNews || !(yield* setMark(dir, end.h, 'heard'))) return null;
  return {
    handover: { outcome: 'called off', why: end.why },
    howToAnswer: howToGoOn(dir, end, taker),
  };
});

/** What a `wait` prints now, or null when there is nothing yet. It fails when the agent may not wait on the desk. */
export const claimInPlace = Effect.fnUntraced(function* <A, E, R>(
  dir: string,
  caller: Caller,
  claim: Effect.Effect<A, E, R>,
) {
  // Each step looks again and in this order, because the handover can end between two of them.
  const place = yield* placeOf(dir, caller);
  const outcome = yield* claimOutcome(dir, caller);
  if (outcome || place === 'watching' || place === 'damaged') return outcome;
  const refusal = yield* refusalFor(dir, caller);
  if (refusal) return yield* new NotItsDesk({ message: refusal });
  return yield* claim;
});

/** What `ea-page next` says of a handover. `alone` leaves out all other lines, because their work is not for this agent now. */
export type Next = { alone: boolean; lines: string[] };

const alone = (line: string): Next => ({ alone: true, lines: [line] });
const beside = (...some: string[]): Next => ({ alone: false, lines: some });

function nextFor({ desk, place }: Seen, caller: Caller): Next {
  const { dir, hand, ends, ea } = desk;
  const refusal = REFUSALS[place];
  if (place === 'watching') return alone(lines.watch(dir));
  if (place === 'taking') return alone(lines.takeOver(dir, hand!));
  if (place === 'replaced') return alone(`note ${refusal}`);
  if (refusal) return alone(`note ${refusal}: do nothing on it`);
  if (place === 'asked') return beside(lines.handOver(dir, hand!));
  const end = endOf(hand?.h, ends);
  if (!hand || !end) return beside();
  if (end.outcome === 'called off' && caller.is(hand.from)) {
    const taker = takerAfter(hand.from, ea);
    return taker ? alone(`note ${taker}: do nothing on it`) : beside(lines.calledOff(end));
  }
  const isNext = end.to ? caller.is(end.to) || isGone(end.to) : end.lost;
  return isNext && hand.note && !isMarked(dir, hand.h, 'said')
    ? beside(lines.tookOver(hand))
    : beside();
}

export const nextOfHandover = (dir: string, caller: Caller): Effect.Effect<Next> =>
  see(dir, caller).pipe(
    Effect.map((seen) => nextFor(seen, caller)),
    Effect.catchTag('Damaged', ({ message }) =>
      Effect.succeed(alone(`note ${message}: do nothing on it`)),
    ),
  );
