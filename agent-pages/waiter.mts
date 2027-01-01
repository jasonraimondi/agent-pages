import { constants } from 'node:os';
import * as Effect from 'effect/Effect';
import { shellQuote } from './unread.mts';
import { ofThisMachine, Processes } from './src/waiting/processes.mts';
import { type LiveWaiter, ownRecord, type Target } from './src/waiting/record.mts';
import * as terminal from './src/waiting/terminal.mts';
import * as waiting from './src/waiting/waiting.mts';

export { isSuspended, processStart } from './src/waiting/processes.mts';
export { formatWaiter, type LiveWaiter } from './src/waiting/record.mts';
export { NOT_FOUND } from './src/waiting/terminal.mts';

const here = Effect.provideService(Processes, ofThisMachine);

/** Records that this process waits on a desk or session, until it exits. Only SIGKILL leaves the record behind. */
export function recordWaiter(dir: string, target: Target): void {
  const folder = waiting.folderOf(dir);
  const again = `${target === 'desk' ? 'ea-page next' : 'grill-page log'} ${shellQuote(dir)}`;
  process.once('exit', () => Effect.runSync(waiting.forget(folder, process.pid)));
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.once(signal, () => {
      if (signal === 'SIGTERM') console.error(`this wait was stopped. Unless you did that, another session can have this ${target} now. If it was printing an answer, run ${again} to find that again`);
      process.exit(128 + constants.signals[signal]);
    });
  }
  Effect.runSync(waiting.remember(folder, ownRecord(process.env, new Date())));
}

/**
 * Checks whether `pid` is still the waiter recorded at `startedAt`.
 * Returns `false` if the process is gone or the PID was reused by a newer process,
 * `true` if `ps` confirms the start time matches, or `null` if `ps` cannot verify it.
 */
export const matchesWaiter = (pid: number, startedAt: string): boolean | null =>
  Effect.runSync(here(waiting.matches(pid, startedAt)));

/** The live waits that run on a desk or session now, sweeping any dead or PID-reused records left behind. */
export const liveWaiters = (dir: string): LiveWaiter[] => Effect.runSync(here(waiting.liveOn(dir)));

/** Stops these waits on a desk. */
export const stopWaiters = (dir: string, waiters: LiveWaiter[]): Promise<void> => Effect.runPromise(here(waiting.stop(dir, waiters)));

/** Throws when Herdr says that the terminal of this process has ended. */
export const requireTerminal = (): Promise<void> => Effect.runPromise(terminal.requireTerminal);

/**
 * Registers this process as the waiter on `dir`, refusing when another wait is already running
 * unless `replace` is true (in which case the old waiter process(es) are terminated first).
 */
export async function acquireWaiter(dir: string, options: waiting.Options): Promise<void> {
  await Effect.runPromise(here(waiting.acquire(dir, options, Effect.sync(() => recordWaiter(dir, options.target)))));
}
