import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { eaOf, isUsedSince, readMemory } from '../../ea/memory.ts';
import { formatWaiter, isSuspended, liveWaiters, matchesWaiter } from '../../waiter.ts';
import { busyHelpers } from '../helpers/runs.ts';
import { Herdr, isOwn, startedAfter } from '../herdr/herdr.ts';
import { canAgree, endTerminal, requireQuiet } from '../launching/closing.ts';
import { changed, Desks, isoNow, type LaunchDesk, refuse } from '../launching/desks.ts';
import { isWithin, notebook, realOrNull, refusalOf } from '../launching/fitness.ts';
import { askPath, closesOld, readLaunch } from '../launching/record.ts';
import { runEa } from '../launching/run.ts';
import { adoptFresh, start } from '../launching/starting.ts';
import { damageOf } from './desk.ts';
import { ageOf, busyWith, moveOffer, type Offer, REST_MS } from './moves.ts';
import { type Caller, isGone, isSameAgent } from './place.ts';
import {
  type Handover,
  type Holder,
  isMarked,
  newestOf,
  type Outcome,
  outcomesOf,
  readHandover,
  setMark,
  settle,
  takenOf,
  updateHandover,
  writeHandover,
} from './record.ts';
import { afterEvent, stageOf } from './stages.ts';

const OFFER_AGAIN_MS = 250;

/**
 * Whether an EA other than the two of a handover has waited on the desk since it ended. When the clock was set back, the
 * last wait of the old one can have a later time than the end.
 */
function hasOtherSince(dir: string, { at, from, to }: Outcome): boolean {
  const ea = eaOf(dir);
  return ea !== null && ea.at > at && !isSameAgent(ea, from) && !(to && isSameAgent(ea, to));
}

/** Remembers that the EA that has a desk since a handover wrote on it: the one that took it, or one that has also waited there. */
export const recordFirstWrite = Effect.fnUntraced(function* (
  dir: string,
  terminal: string | undefined,
  caller: Caller,
) {
  const end = (yield* newestOf(dir))?.end;
  if (!end || !(end.outcome === 'taken' || end.lost)) return;
  const ea = eaOf(dir);
  const hasWaited = terminal && ea?.terminal === terminal && ea.at >= end.at;
  if (hasWaited || (end.to && caller.is(end.to))) yield* setMark(dir, end.h, 'said');
});

/** How full the EA of a desk is, or null when that is not known for sure. */
const measure = Effect.fnUntraced(function* (dir: string) {
  const { pid, at, terminal } = eaOf(dir) ?? {};
  if (!pid || !at || !terminal) return null;
  const memory = yield* Effect.promise(() => readMemory(dir, terminal));
  if (!memory || memory.tokens === null) return null;
  return { from: { pid, at, terminal } satisfies Holder, tokens: memory.tokens };
});

const askIfFull = Effect.fnUntraced(function* (id: string, { dir, tenant }: LaunchDesk) {
  const full = yield* measure(dir);
  if (!full || full.tokens < (yield* Desks).fullTokens) return;
  const { from, tokens } = full;
  const ends = yield* outcomesOf(dir);
  const now = yield* Clock.currentTimeMillis;
  const wasHere = ({ offered, from: { pid, at } }: Outcome) =>
    offered && pid === from.pid && !isGone({ pid, at });
  if (ends.some(wasHere)) return;
  const taken = (yield* takenOf(dir)).at(-1);
  if (taken && now - Date.parse(taken.at) < REST_MS) return;
  if (existsSync(askPath(dir)) || canAgree(dir, now) || refusalOf(tenant)) return;
  const terminal = yield* (yield* Herdr).terminal(from.terminal);
  // Another process can have taken the desk while its memory was read.
  if (!terminal || !isSameAgent(eaOf(dir), from)) return;
  const before = [startedAfter(terminal), (yield* readHandover(dir))?.h ?? 0];
  const h = Math.max(...before, ...ends.map((end) => end.h)) + 1;
  const askedAt = yield* isoNow;
  yield* writeHandover(dir, { h, from, own: isOwn(terminal, id), tokens, askedAt });
  yield* changed(id);
});

/** Starts an EA when none is left, and ends the terminal of the fresh one. That can come up late, also after an error, and has no way to the desk. */
const tendCalledOff = Effect.fnUntraced(function* (
  id: string,
  dir: string,
  { h, launchedAt }: Handover,
  end: Outcome,
) {
  const isReplaced = (readLaunch(dir)?.at ?? '') > end.at;
  if (end.lost && !isReplaced && !hasOtherSince(dir, end)) yield* start(id);
  if (!launchedAt || (yield* Clock.currentTimeMillis) - Date.parse(end.at) > REST_MS) return;
  const fresh = yield* (yield* Herdr).startedFor(id, h);
  if (fresh) yield* endTerminal(fresh.address);
});

const callOff = Effect.fnUntraced(function* (
  id: string,
  dir: string,
  hand: Handover,
  why: string,
  lost?: true,
) {
  const end = yield* settle(dir, hand, {
    outcome: 'called off',
    why: why.replace(/\.$/, ''),
    ...(lost && { lost }),
  });
  yield* changed(id);
  // The fresh EA can have taken the desk at the same moment.
  if (end.outcome === 'called off') yield* tendCalledOff(id, dir, hand, end);
});

const tendRequest = Effect.fnUntraced(function* (id: string, dir: string, hand: Handover) {
  const { from } = hand;
  if (isGone(from)) return yield* callOff(id, dir, hand, 'the EA ended before it');
  if (!isSameAgent(eaOf(dir), from)) {
    return yield* callOff(id, dir, hand, 'another session took the desk');
  }
  const now = yield* measure(dir);
  if (!now || !(now.tokens < (yield* Desks).fullTokens)) return;
  const size = (Math.round(now.tokens / 1000) * 1000).toLocaleString('en');
  yield* callOff(id, dir, hand, `the memory of the EA was cut to about ${size} tokens first`);
});

const launchFresh = Effect.fnUntraced(function* (id: string, desk: LaunchDesk, hand: Handover) {
  const { dir, tenant } = desk;
  const refusal = refusalOf(tenant);
  if (refusal) return yield* callOff(id, dir, hand, `this page cannot start an EA: ${refusal}`);
  // The mark comes first, because a server that ends now must know that a terminal can exist.
  yield* updateHandover(dir, hand.h, { launchedAt: hand.launchedAt ?? (yield* isoNow) });
  const { address: to, error, isUnclear } = yield* runEa(id, desk, hand.h, true);
  if (to) yield* updateHandover(dir, hand.h, { to });
  else if (!isUnclear) {
    const marked = (yield* readHandover(dir))!;
    return yield* callOff(id, dir, marked, `the fresh EA could not start: ${error}`);
  }
  yield* changed(id);
});

function watchOn(dir: string): Offer['watch'] {
  const watches = liveWaiters(dir);
  if (watches.some(({ pid, startedAt }) => matchesWaiter(pid, startedAt) === true)) return 'yes';
  return watches.length ? 'unclear' : 'no';
}

const tendOffer = Effect.fnUntraced(function* (id: string, desk: LaunchDesk, hand: Handover) {
  const { dir } = desk;
  const { from, h, to, offeredAt, launchedAt } = hand;
  const herdr = yield* Herdr;
  const runs = matchesWaiter(from.pid, from.at);
  const fresh = yield* to ? herdr.terminal(to) : herdr.startedFor(id, h);
  if (!to && fresh) {
    yield* updateHandover(dir, h, {
      to: fresh.address,
      launchedAt: launchedAt ?? (yield* isoNow),
    });
  }
  const since = Date.parse(launchedAt ?? offeredAt!);
  const move = moveOffer({
    old: runs === null ? 'unclear' : runs ? 'runs' : 'gone',
    watch: runs ? watchOn(dir) : 'unclear',
    fresh: fresh === undefined ? 'unclear' : fresh ? 'lives' : 'gone',
    start: to ? 'known' : launchedAt ? 'asked' : 'none',
    age: ageOf((yield* Clock.currentTimeMillis) - since),
  });
  switch (move.kind) {
    case 'keep':
      return;
    case 'start the fresh EA':
      return yield* launchFresh(id, desk, hand);
    case 'call off':
      return yield* callOff(id, dir, hand, move.why, move.lost);
  }
});

/** Starts one more EA when the fresh one ended before it wrote anything. */
const tendTaken = Effect.fnUntraced(function* (id: string, dir: string, end: Outcome) {
  const { h, to } = end;
  yield* adoptFresh(dir);
  const launch = readLaunch(dir);
  const isIts = to && launch?.terminal === to.terminal && !launch.closedAt;
  if (!isIts || isMarked(dir, h, 'said') || hasOtherSince(dir, end)) return;
  if ((yield* (yield* Herdr).terminal(to.terminal)) === null) yield* start(id);
});

/** Whether the agent that lost a desk is the EA of another one, or waits there. */
const hasOtherDesk = (dirs: string[], dir: string, { pid, terminal }: Holder): boolean =>
  dirs.some((other) => {
    if (other === dir) return false;
    const ea = eaOf(other);
    return (
      (ea?.pid === pid && !isGone({ pid, at: ea.at })) ||
      liveWaiters(other).some((w) => w.agentPane?.id === terminal)
    );
  });

/** Ends the terminal of one old EA, or gives the reason why it stays. One that the page did not start ends only when the user pressed for it, or set that. */
const endOld = Effect.fnUntraced(function* (
  id: string,
  dir: string,
  { h, from, at }: Outcome,
  isPressed: boolean,
) {
  const old = yield* (yield* Herdr).terminal(from.terminal);
  if (old === undefined) return 'Herdr does not answer';
  if (old) {
    const needsLeave = !isPressed && !isOwn(old, id);
    if (needsLeave && !closesOld()) return 'the page did not start it';
    // Herdr could have given the address to a new terminal since.
    const runs = matchesWaiter(from.pid, from.at);
    if (runs === null) return 'this page cannot tell whether the old session still runs';
    if (!runs) {
      return 'the old session has already ended, but its tab is still open. Close that tab in Herdr on your Mac';
    }
    const isStopped = isSuspended(from.pid);
    if (isStopped === null) return 'this page cannot tell whether the old session still runs';
    if (isStopped) {
      return 'it is suspended in its tab, where another session can run now. Look at it in Herdr on your Mac';
    }
    if (hasOtherDesk((yield* Desks).dirs(), dir, from)) return 'it is the EA of another brief now';
    if (needsLeave && (yield* Effect.promise(() => isUsedSince(from, at))) !== false) {
      return 'the user can have gone on to use it';
    }
    // This look comes last, because the user can still talk with it in its terminal.
    const busy = yield* requireQuiet(from.terminal).pipe(
      Effect.map(busyWith),
      Effect.catch((err) => Effect.succeed(err.message)),
    );
    if (busy !== undefined) return busy;
    yield* endTerminal(from.terminal);
  }
  yield* setMark(dir, h, 'ended');
  yield* changed(id);
  return undefined;
});

/** Asks a full EA to hand its desk over, or moves the handover of a desk on. */
export const tend = Effect.fnUntraced(function* (id: string) {
  const desk = (yield* Desks).desk(id);
  if (!desk || (yield* damageOf(desk.dir))) return;
  const { dir } = desk;
  const { hand, end } = (yield* newestOf(dir)) ?? {};
  const stage = stageOf(hand ?? null, end);
  if (stage === 'asked') yield* tendRequest(id, dir, hand!);
  else if (stage === 'offered') yield* tendOffer(id, desk, hand!);
  else {
    if (stage === 'taken') yield* tendTaken(id, dir, end!);
    if (stage === 'called off') yield* tendCalledOff(id, dir, hand!, end!);
    yield* askIfFull(id, desk);
  }
  // Each old EA ends once the next one has written on the desk.
  for (const taken of yield* takenOf(dir)) {
    if (isMarked(dir, taken.h, 'said') && !isMarked(dir, taken.h, 'ended')) {
      yield* endOld(id, dir, taken, false);
    }
  }
});

/** Takes the offer of an EA that was asked to hand its desk over. It fails, and the EA keeps the desk, when anything speaks against it. */
export const offer = Effect.fnUntraced(function* (
  id: string,
  { pid, terminal, note }: Record<string, unknown>,
) {
  const { desk, settleMs } = yield* Desks;
  const { dir } = desk(id)!;
  const { hand = null, end } = (yield* newestOf(dir)) ?? {};
  const stage = stageOf(hand, end);
  const isAsked =
    hand &&
    afterEvent(stage, 'offer') === 'offered' &&
    hand.from.pid === pid &&
    hand.from.terminal === terminal &&
    matchesWaiter(hand.from.pid, hand.from.at) === true;
  if (!isAsked) {
    return yield* refuse('the page did not ask this session to hand the desk over');
  }
  // The answer to the first offer can have been lost.
  if (stage === 'offered') return;
  const { h, from, askedAt } = hand;
  const path = typeof note === 'string' && isAbsolute(note) ? realOrNull(note) : null;
  const file = path && statSync(path);
  if (!path || !file || !file.isFile()) {
    return yield* refuse('the note is not a file');
  }
  if (![notebook(), realpathSync(dir)].some((folder) => folder && isWithin(path, folder))) {
    return yield* refuse('the note is not in the notebook or the desk');
  }
  if (!(file.mtimeMs > Date.parse(askedAt))) {
    return yield* refuse('the note is older than the request, so write what holds now');
  }
  const busy = busyHelpers(dir);
  if (busy) return yield* refuse(busy);
  const deadline = (yield* Clock.currentTimeMillis) + settleMs;
  const untilQuiet: Effect.Effect<unknown, Error, Herdr> = Effect.catch(
    requireQuiet(from.terminal),
    Effect.fnUntraced(function* (err) {
      if ((yield* Clock.currentTimeMillis) >= deadline) return yield* Effect.fail(err);
      yield* Effect.sleep(OFFER_AGAIN_MS);
      return yield* untilQuiet;
    }),
  );
  yield* untilQuiet;
  // Herdr took its time, and another session can have come to the desk since.
  const waiters = liveWaiters(dir);
  if (waiters.length) {
    const named = waiters.map(formatWaiter).join(', ');
    return yield* refuse(`a wait still runs on the desk: ${named}`);
  }
  if (!isSameAgent(eaOf(dir), from)) {
    return yield* refuse('another session took the desk since');
  }
  yield* updateHandover(dir, h, { note: path, offeredAt: yield* isoNow });
  yield* changed(id);
});

/** Ends the old EA of handover `h` for the user. It fails, and the terminal stays, when anything speaks against it. */
export const closeOld = Effect.fnUntraced(function* (id: string, h: number) {
  const { dir } = (yield* Desks).desk(id)!;
  const end = (yield* takenOf(dir)).find((taken) => taken.h === h);
  if (!end || !isMarked(dir, h, 'said')) {
    return yield* refuse('this desk has no old session to close');
  }
  if (isMarked(dir, h, 'ended')) return;
  const why = yield* endOld(id, dir, end, true);
  if (why) yield* refuse(why);
});
