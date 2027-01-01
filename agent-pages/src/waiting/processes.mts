import { execFileSync } from 'node:child_process';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type { Signal } from './stopping.mts';

/** The processes of this machine, as far as a wait has to know them. */
export class Processes extends Context.Service<
  Processes,
  {
    isAlive(pid: number): Effect.Effect<boolean>;
    startOf(pid: number): Effect.Effect<number | null>;
    send(pid: number, signal: Signal): Effect.Effect<void>;
  }
>()('agent-pages/waiting/Processes') {}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** When a process started, or null where `ps` cannot say, as in a sandbox. */
export function processStart(pid: number): number | null {
  try {
    const started = Date.parse(
      execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
        encoding: 'utf8',
        env: { ...process.env, LC_ALL: 'C' },
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
    return Number.isNaN(started) ? null : started;
  } catch {
    return null;
  }
}

/** Whether a process is suspended, as with Ctrl-Z, or null where `ps` cannot say. */
export function isSuspended(pid: number): boolean | null {
  try {
    return execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).startsWith('T');
  } catch {
    return null;
  }
}

export const ofThisMachine = Processes.of({
  isAlive: (pid) => Effect.sync(() => isAlive(pid)),
  startOf: (pid) => Effect.sync(() => processStart(pid)),
  send: (pid, signal) =>
    Effect.sync(() => {
      try {
        process.kill(pid, signal);
      } catch {
        // It ended by itself.
      }
    }),
});
