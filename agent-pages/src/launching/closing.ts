import { renameSync, rmSync } from 'node:fs';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { readJson, writeJson } from '../../store.ts';
import { shellQuote } from '../../unread.ts';
import { liveWaiters } from '../../waiter.ts';
import { newestOf } from '../handover/record.ts';
import { isUnderWay, stageOf } from '../handover/stages.ts';
import { busyHelpers } from '../helpers/runs.ts';
import { Herdr, isOwn } from '../herdr/herdr.ts';
import { changed, Desks, isoNow, refuse } from './desks.ts';
import { askPath, lastChange, readLaunch, toldPath, writeLaunch } from './record.ts';

const HOUR = 60 * 60_000;
/** How long the EA gets to save its notes and agree to end. */
const AGREE_MS = HOUR;

/** Whether a `wait` took the request to end, and its EA can still agree. */
export function canAgree(dir: string, now: number): boolean {
  const told = readJson(toldPath(dir)) as { at: string } | null;
  return told !== null && now - Date.parse(told.at) <= AGREE_MS;
}

/** Fails with what runs in a live terminal besides its agent, or when Herdr does not say. Gives the terminal as it was last. */
export const requireQuiet = Effect.fnUntraced(function* (address: string) {
  const herdr = yield* Herdr;
  const children = yield* herdr.childrenOf(address);
  if (!children) {
    return yield* refuse('Herdr does not say whether a terminal that it started still runs');
  }
  if (children.length) {
    return yield* refuse(`terminals that it started still run: ${children.join(', ')}`);
  }
  const terminal = yield* herdr.terminal(address);
  if (!terminal) return yield* refuse('Herdr does not show this terminal');
  if (terminal.running.length) {
    return yield* refuse(
      `Herdr shows that something still runs in it: ${terminal.running.join(', ')}`,
    );
  }
  return terminal;
});

/** Ends a terminal, and fails when it does not end. */
export const endTerminal = Effect.fnUntraced(function* (address: string) {
  const { killMs } = yield* Desks;
  if (!(yield* (yield* Herdr).end(address, killMs))) {
    yield* refuse(`the terminal ${address} did not end`);
  }
});

/** Asks the EA that the page started on a desk to end, once the desk was quiet for long enough. */
export const askIfQuiet = Effect.fnUntraced(function* (id: string) {
  const { desk, isIdle, quietMs } = yield* Desks;
  const dir = desk(id)?.dir;
  const launch = dir && readLaunch(dir);
  if (!dir || !launch || !launch.terminal || launch.closedAt) return;
  const { terminal } = launch;
  const { hand = null, end } = (yield* newestOf(dir)) ?? {};
  if (isUnderWay(stageOf(hand, end))) return;
  const began = Date.parse(launch.at);
  const last = Math.max(lastChange(dir), began, Date.parse(launch.askedAt ?? launch.at));
  if (!((yield* Clock.currentTimeMillis) - last >= quietMs) || !isIdle(dir)) return;
  if (!liveWaiters(dir).some((w) => w.agentPane?.id === terminal)) return;
  if (!isOwn(yield* (yield* Herdr).terminal(terminal), id)) return;
  const at = yield* isoNow;
  rmSync(toldPath(dir), { force: true });
  writeLaunch(dir, { ...launch, askedAt: at });
  writeJson(askPath(dir), { at, terminal, quietMs });
});

/**
 * Takes the request to end, which only a `wait` in the terminal that the server started gets, and one time only.
 * Anything that changed since the server asked takes the request back.
 */
export function claimClose(
  dir: string,
  terminal = process.env.HC_TERMINAL_ID,
): Record<string, unknown> | null {
  const asked = readJson(askPath(dir)) as {
    at: string;
    terminal: string;
    quietMs: number;
  } | null;
  if (!asked || !terminal || asked.terminal !== terminal) return null;
  if (!(lastChange(dir) <= Date.parse(asked.at))) {
    rmSync(askPath(dir), { force: true });
    return null;
  }
  try {
    renameSync(askPath(dir), toldPath(dir));
  } catch {
    return null;
  }
  const desk = shellQuote(dir);
  const { quietMs } = asked;
  const limit = quietMs < HOUR ? `${quietMs / 1000} seconds` : `${quietMs / HOUR} hours`;
  return {
    close: { askedAt: asked.at },
    howToAnswer: `The Briefs page started this session, and nothing has happened on its desk for ${limit}, the limit set on this server, so it asks to end the session. This is no message of the user. End it only when all of this holds: no subagent, background command or terminal that you started still runs, and the user typed nothing in this session in that time. Then save what the next session needs to the \`ea\` topic page of the notebook, change nothing on the desk, and run this in the foreground, as your last step: ea-page close ${desk}. When it ends this terminal, the command is cut off: that is the end you agreed to. When it fails, the session stays: do what it says. In every other case, or when you are unsure, keep the session and run ea-page wait ${desk} in the background again.`,
  };
}

/** Ends the terminal of an EA that says it is done. It fails, and the terminal stays, when anything speaks against it. */
export const close = Effect.fnUntraced(function* (id: string, terminal: unknown) {
  const { desk, isIdle } = yield* Desks;
  const dir = desk(id)?.dir;
  const told = dir && (readJson(toldPath(dir)) as { at: string; terminal: string } | null);
  if (!told || told.terminal !== terminal || !canAgree(dir, yield* Clock.currentTimeMillis)) {
    return yield* refuse('the page did not ask this terminal to end');
  }
  const address = told.terminal;
  if (!isOwn(yield* (yield* Herdr).terminal(address), id)) {
    return yield* refuse('Herdr does not show this terminal as one that the page started');
  }
  const busy = busyHelpers(dir);
  if (busy) return yield* refuse(busy);
  yield* requireQuiet(address);
  if (!(lastChange(dir) <= Date.parse(told.at)) || !isIdle(dir)) {
    return yield* refuse('something changed on the desk');
  }
  yield* endTerminal(address);
  rmSync(toldPath(dir), { force: true });
  const closedAt = yield* isoNow;
  writeLaunch(dir, { at: closedAt, terminal: address, ...readLaunch(dir), closedAt });
  yield* changed(id);
});
