import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import type { Memory } from '../../ea/memory.mts';
import { matchesWaiter } from '../../waiter.mts';
import { Desks } from '../launching/desks.mts';
import { refusalOf } from '../launching/fitness.mts';
import { seenPanes } from '../launching/panes.mts';
import { readLaunch } from '../launching/record.mts';
import { damageOf } from './desk.mts';
import { isMarked, newestOf, type Outcome, takenOf } from './record.mts';
import { stageOf } from './stages.mts';
import { REST_MS, STEP_MS } from './moves.mts';

/** How long the page tells of a handover that is over. */
const NEWS_MS = 24 * 60 * 60_000;

/** What the page tells of a handover beside the state of the EA. */
export type HandoverNews =
  | { state: 'asked'; tokens: number; isLate: boolean }
  | { state: 'cannot'; tokens: number; why: string }
  /**
   * `silent` is the terminal of a fresh EA that has written nothing, and `close` that of an old one that the user can
   * close. `endable` is the number of its handover, when the page can try to end it.
   */
  | { state: 'taken'; at: string; silent?: string; close?: string; endable?: number }
  | { state: 'failed'; at: string; why: string; lost: boolean };

/** What to tell the user of a handover, given the memory of his EA. */
export const newsOf = Effect.fnUntraced(function* (
  id: string,
  memory: Memory | null | undefined,
): Effect.fn.Return<HandoverNews | undefined, Error, Desks> {
  const desks = yield* Desks;
  const desk = desks.desk(id)!;
  const { dir } = desk;
  if (yield* damageOf(dir)) return undefined;
  const now = yield* Clock.currentTimeMillis;
  const ageOf = ({ at }: Pick<Outcome, 'at'>) => now - Date.parse(at);
  const { hand, end } = (yield* newestOf(dir)) ?? {};
  const stage = stageOf(hand ?? null, end);
  if (stage === 'offered') return undefined;
  if (stage === 'asked') {
    const { tokens, askedAt } = hand!;
    return { state: 'asked', tokens, isLate: ageOf({ at: askedAt }) > REST_MS };
  }
  if (stage === 'called off' && end!.offered && ageOf(end!) < NEWS_MS) {
    const { at, why = '', lost } = end!;
    return { state: 'failed', at, why, lost: Boolean(lost) };
  }
  const taken = yield* takenOf(dir);
  const last = taken.at(-1);
  const open = taken.filter(
    ({ h, own }) => !own && isMarked(dir, h, 'said') && !isMarked(dir, h, 'ended'),
  );
  const endable = open.find(({ from }) => matchesWaiter(from.pid, from.at));
  const old = endable ?? open[0];
  if (last && (old || ageOf(last) < NEWS_MS)) {
    const isSilent = ageOf(last) > STEP_MS && !isMarked(dir, last.h, 'said');
    const silent = isSilent ? readLaunch(dir)?.terminal : undefined;
    return {
      state: 'taken',
      at: last.at,
      ...(silent && { silent }),
      ...(old && { close: old.from.terminal, ...(endable && { endable: endable.h }) }),
    };
  }
  if (!memory?.tokens || memory.tokens < desks.fullTokens) return undefined;
  const why =
    (yield* seenPanes(desk))[0]?.pane.host === 'herdr'
      ? refusalOf(desk.tenant)
      : 'it does not run in Herdr. When it suits you, close it there and start a new one here.';
  return why ? { state: 'cannot', tokens: memory.tokens, why } : undefined;
});
