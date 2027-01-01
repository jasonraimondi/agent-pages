import { basename } from 'node:path';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { HttpError } from '../../http.mts';
import { liveWaiters, stopWaiters } from '../../waiter.mts';
import { damageOf } from '../handover/desk.mts';
import { isGone } from '../handover/place.mts';
import { newestOf, outcomesOf, takenOf } from '../handover/record.mts';
import { stageOf } from '../handover/stages.mts';
import { type Found, Herdr, isOwn } from '../herdr/herdr.mts';
import { changed, Desks, isoNow, type LaunchDesk } from './desks.mts';
import { refusalOf } from './fitness.mts';
import { type SeenPane, seenPanes } from './panes.mts';
import { readLaunch, writeLaunch } from './record.mts';
import { runEa } from './run.mts';
import {
  counts,
  type EaState,
  handingOver,
  isRecent,
  STARTING,
  startsOne,
  stateOfOwn,
  stateOfPanes,
  stateWithout,
  unreadable,
} from './state.mts';

/** How many terminals Herdr is asked about at once. */
const ASK_AT_ONCE = 4;

/** The socket of the core that `hc` asks from here, or undefined where that is not sure: `hc` does not read HC_TERMINAL_SOCKET. */
function ownCore({ HC_SOCKET, HC_SESSION, HC_TERMINAL_SOCKET } = process.env): string | undefined {
  if (HC_SOCKET) return HC_SOCKET;
  const isThat =
    HC_TERMINAL_SOCKET && basename(HC_TERMINAL_SOCKET) === `${HC_SESSION || 'default'}.sock`;
  return isThat ? HC_TERMINAL_SOCKET : undefined;
}

/**
 * The waits on a desk, without those whose terminal has ended: nobody reads what they print, so they are stopped.
 * A wait that names no core, or another one than `hc` asks from here, can have a terminal that this `hc` does not know.
 */
const readWaiters = Effect.fnUntraced(function* (dir: string) {
  const herdr = yield* Herdr;
  const waiters = liveWaiters(dir);
  const core = ownCore();
  const ended = yield* Effect.forEach(
    waiters,
    ({ agentPane, core: its }) =>
      agentPane?.host === 'herdr' && its !== undefined && its === core
        ? Effect.map(herdr.terminal(agentPane.id), (terminal) => terminal === null)
        : Effect.succeed(false),
    { concurrency: 'unbounded' },
  );
  const gone = waiters.filter((_, i) => ended[i]);
  if (!gone.length) return waiters;
  for (const waiter of gone) {
    yield* Effect.tryPromise({
      try: () => stopWaiters(dir, [waiter]),
      catch: (err) => err as Error,
    }).pipe(Effect.catch((err) => Effect.sync(() => console.error(`ea: ${err.message}`))));
  }
  return liveWaiters(dir);
});

/** The number of the handover that gave the desk to its EA, or 0 when none did. */
const holderOf = (dir: string) => Effect.map(takenOf(dir), (taken) => taken.at(-1)?.h ?? 0);

/** Makes the EA that took a desk the one that the page started there. The wait that takes it tells the server nothing. */
export const adoptFresh = Effect.fnUntraced(function* (dir: string) {
  const { hand, end } = (yield* newestOf(dir)) ?? {};
  const at = hand?.launchedAt;
  if (!at || !end?.to || (readLaunch(dir)?.at ?? '') >= at) return;
  writeLaunch(dir, { at, terminal: end.to.terminal, upAt: end.at });
});

/** Brings `ea.json` up to what Herdr and the waits show, and gives what it holds then. */
const noteLaunch = Effect.fnUntraced(function* (
  { dir }: LaunchDesk,
  id: string,
  own: Found,
  terminals: (string | undefined)[],
) {
  let launch = readLaunch(dir);
  if (own && launch && launch.terminal !== own.address) {
    // A start that Herdr finished after this server gave up on it, or stopped.
    const { error: _late, ...rest } = launch;
    launch = { ...rest, terminal: own.address };
    writeLaunch(dir, launch);
  }
  if (!launch && isOwn(own, id)) {
    launch = { at: yield* isoNow, terminal: own.address };
    writeLaunch(dir, launch);
  }
  const isUp =
    Boolean(launch?.upAt) ||
    (launch?.terminal !== undefined && terminals.includes(launch.terminal));
  if (launch && isUp && !launch.upAt) writeLaunch(dir, { ...launch, upAt: yield* isoNow });
  return { launch, isUp };
});

/** All terminals count, because a helper that wrote last from its own terminal can end before the EA does. */
const lookAtPanes = Effect.fnUntraced(function* (panes: SeenPane[]) {
  const herdr = yield* Herdr;
  const isInHerdr = ({ pane }: SeenPane) => pane.host === 'herdr';
  const look = Effect.fnUntraced(function* (seen: SeenPane) {
    const terminal = yield* herdr.terminal(seen.pane.id);
    if (terminal === null) seen.forget();
    // The record of a live terminal that does not count stays.
    return !terminal || counts(terminal, seen, yield* Clock.currentTimeMillis) ? terminal : null;
  });
  const inHerdr = panes.filter(isInHerdr);
  const found: Found[] = [];
  for (let i = 0; i < inHerdr.length; i += ASK_AT_ONCE) {
    const some = inHerdr.slice(i, i + ASK_AT_ONCE);
    found.push(...(yield* Effect.forEach(some, look, { concurrency: 'unbounded' })));
  }
  const now = yield* Clock.currentTimeMillis;
  const outside = panes.filter((seen) => !isInHerdr(seen));
  for (const seen of outside) if (!isRecent(seen, now)) seen.forget();
  return stateOfPanes(
    found,
    outside.find((seen) => isRecent(seen, now)),
  );
});

const lookNow = Effect.fnUntraced(function* (id: string) {
  const herdr = yield* Herdr;
  const desks = yield* Desks;
  const desk = desks.desk(id);
  if (!desk) return yield* Effect.fail(new HttpError(404, 'no such desk'));
  const { dir, tenant } = desk;
  const damaged = yield* damageOf(dir);
  if (damaged) return unreadable(damaged);
  const { hand, end } = (yield* newestOf(dir)) ?? {};
  if (hand && stageOf(hand, end) === 'offered') {
    return handingOver(hand, () => isGone(hand.from), yield* Clock.currentTimeMillis);
  }
  yield* adoptFresh(dir);
  const panes = yield* seenPanes(desk);
  // The user can have moved the files of a handover away, and then each EA that is still open can act on the desk.
  const h = hand || (yield* outcomesOf(dir)).length ? yield* holderOf(dir) : 'any';
  const [waiters, own] = yield* Effect.all([readWaiters(dir), herdr.startedFor(id, h)], {
    concurrency: 'unbounded',
  });
  const waits = waiters.map(({ agentPane }) => ({ terminal: agentPane?.id }));
  const terminals = [...panes.map(({ pane }) => pane.id), ...waits.map((w) => w.terminal)];
  const started = yield* noteLaunch(desk, id, own, terminals);
  const open = stateOfOwn(waits, own, started, yield* Clock.currentTimeMillis);
  return (
    open ??
    (yield* lookAtPanes(panes)) ??
    stateWithout(refusalOf(tenant), started, () => desks.hasUnread(dir))
  );
});

/** Whether an EA is open for a desk, and what to tell the user of it. */
export const look = Effect.fnUntraced(function* (id: string) {
  const { starting, looks, freshMs } = yield* Desks;
  if (starting.has(id)) return STARTING;
  const shared = looks.get(id);
  if (shared && (yield* Clock.currentTimeMillis) < shared.until) {
    const state = yield* shared.state;
    const left = Math.max(250, shared.until - (yield* Clock.currentTimeMillis));
    return { ...state, askAgainIn: Math.min(state.askAgainIn, left) };
  }
  const context = yield* Effect.context<Herdr | Desks>();
  const state = yield* Effect.cached(Effect.provideContext(lookNow(id), context));
  const own = { state, until: Infinity };
  looks.set(id, own);
  const keep = Effect.map(Clock.currentTimeMillis, (now) => {
    own.until = now + freshMs;
  });
  return yield* Effect.ensuring(state, keep);
});

const launch = Effect.fnUntraced(function* (id: string, desk: LaunchDesk) {
  const { dir } = desk;
  const begun = { at: yield* isoNow };
  // It comes before the start, because a server that ends now must know that a terminal can exist.
  writeLaunch(dir, begun);
  const { address: terminal, error } = yield* runEa(id, desk, yield* holderOf(dir));
  writeLaunch(dir, { ...begun, ...(terminal ? { terminal } : { error }) });
});

/** Starts an EA for a desk unless one is open, or can be. */
export const start = Effect.fnUntraced(function* (
  id: string,
): Effect.fn.Return<EaState, Error, Herdr | Desks> {
  const { desk, starting, looks, freshMs } = yield* Desks;
  const before = yield* lookNow(id);
  if (!startsOne(before)) {
    yield* changed(id);
    looks.set(id, {
      state: Effect.succeed(before),
      until: (yield* Clock.currentTimeMillis) + freshMs,
    });
    return before;
  }
  starting.add(id);
  yield* changed(id);
  yield* launch(id, desk(id)!).pipe(
    Effect.ensuring(
      Effect.suspend(() => {
        starting.delete(id);
        return changed(id);
      }),
    ),
  );
  return yield* lookNow(id);
});
