import { resolve } from 'node:path';
import * as Effect from 'effect/Effect';
import { call, ensureServer } from '../../../client.mts';
import { placeOf, readHandover, refusalFor, takerFrom } from '../../../ea/handover.mts';
import { claudePid } from '../../../ea/memory.mts';
import { HttpError } from '../../../http.mts';
import { shellQuote } from '../../../unread.mts';
import { liveWaiters, stopWaiters } from '../../../waiter.mts';
import { failThrown, fromPromise } from '../../run.mts';
import { waitOnDesk } from '../../waiting/desk.mts';
import { flag, hasFlag, parseTimeout, positional } from '../arguments.mts';
import type { Command } from '../cli.mts';
import { caller, deskDir } from './desk.mts';

export const wait: Command = (args) => {
  const replace = hasFlag(args, '--replace');
  const seconds = parseTimeout(flag(args, '--timeout'));
  const [dirArg] = positional(args, 1);
  return waitOnDesk(deskDir(dirArg), caller(), { replace, seconds });
};

export const handover: Command = (args) => {
  const [dirArg, note] = positional(args, 2);
  const dir = deskDir(dirArg);
  const me = caller();
  const desk = shellQuote(dir);
  const notOffered = (err: Error) => {
    if (!(err instanceof HttpError && err.status === 409)) {
      return `it is not known whether the desk is offered: ${err.message}. Run ea-page next ${desk}, and do only what it says`;
    }
    return (
      refusalFor(dir, me) ??
      `the desk is still yours: ${err.message}. Run ea-page wait ${desk} in the background again. Then run ea-page next ${desk}, because the wait that was stopped can have claimed a submission without printing it. Offer the desk once that is settled`
    );
  };
  return Effect.gen(function* () {
    const place = placeOf(dir, me);
    if (place === 'replaced') throw new Error(refusalFor(dir, me));
    const taker = place === 'free' && takerFrom(dir, me);
    if (taker) {
      throw new Error(`${taker}, so do nothing on it or for its work, and start no ea-page wait`);
    }
    if (place !== 'asked' && place !== 'watching') {
      throw new Error(
        'the page did not ask this session to hand the desk over, so nothing changed',
      );
    }
    const info = yield* ensureServer;
    const { terminal } = readHandover(dir)!.from;
    if (place === 'asked') {
      const own = liveWaiters(dir).filter(({ agentPane }) => agentPane?.id === terminal);
      yield* fromPromise(() => stopWaiters(dir, own));
    }
    const offer = { dir, note: resolve(note), pid: claudePid(), terminal };
    yield* Effect.mapError(
      call(info, 'ea/api/handover', offer),
      (err) => new Error(notOffered(err)),
    );
    console.log(
      `The desk is offered. Now run ea-page wait ${desk} in the background, which prints the outcome. The fresh EA starts only while that runs. Until then do nothing, on the desk or outside it.`,
    );
    return 0;
  }).pipe(failThrown);
};

function sayEnding(): never {
  console.log('This terminal ends now, as agreed. Nothing is left to do.');
  process.exit(0);
}

export const close: Command = (args) => {
  const [dirArg] = positional(args, 1);
  const dir = deskDir(dirArg);
  return Effect.gen(function* () {
    const info = yield* ensureServer;
    // The end of the terminal reaches this command before its answer does, and it is no stop of the command.
    for (const signal of ['SIGHUP', 'SIGTERM'] as const) {
      process.prependOnceListener(signal, sayEnding);
    }
    yield* Effect.mapError(
      call(info, 'ea/api/close', { dir, terminal: process.env.HC_TERMINAL_ID }),
      ({ message }) =>
        new Error(
          `this session stays open: ${message}. Run ea-page wait again: ea-page wait ${shellQuote(dir)}`,
        ),
    );
    return sayEnding();
  }).pipe(failThrown);
};
