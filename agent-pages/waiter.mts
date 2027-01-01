import * as Effect from 'effect/Effect';
import { ofThisMachine, Processes } from './src/waiting/processes.mts';
import type { LiveWaiter } from './src/waiting/record.mts';
import * as waiting from './src/waiting/waiting.mts';

export { isSuspended, processStart } from './src/waiting/processes.mts';
export { formatWaiter, type LiveWaiter } from './src/waiting/record.mts';
export { NOT_FOUND } from './src/waiting/terminal.mts';

const here = Effect.provideService(Processes, ofThisMachine);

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
