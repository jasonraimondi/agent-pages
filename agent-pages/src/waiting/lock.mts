import { mkdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { createFile, onDisk } from '../files.mts';
import { LockBusy } from './errors.mts';
import { Processes, ranAt } from './processes.mts';

const LOOK_AGAIN_MS = 25;
/** An older command makes the lock first and then writes its pid, so an empty lock can have a holder. */
const EMPTY_MS = 2_000;

/** `name` is what an agent reads when the lock is not free within `timeoutMs`. */
export type Lock = { path: string; name: string; timeoutMs: number };

/** `text` is null where the lock cannot be read. Nobody knows then whose it is, so it counts as held. */
type Seen = { ino: number; mtimeMs: number; text: string | null };

function look(path: string): Seen | null {
  try {
    const { ino, mtimeMs } = statSync(path);
    return { ino, mtimeMs, text: read(path) };
  } catch {
    return null;
  }
}

function read(path: string): string | null {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return null;
  }
}

const unlinkIfStill = (path: string, seen: Seen) =>
  Effect.sync(() => {
    const now = look(path);
    if (now?.ino !== seen.ino || now.text !== seen.text) return;
    try {
      unlinkSync(path);
    } catch {
      // Another process was faster.
    }
  });

/**
 * Whether nobody holds a lock any more. A process that is younger than the lock only got the number of a dead holder.
 * `held` keeps the locks for which that was asked, because each answer costs a `ps` and a look comes every 25 ms.
 */
const isStale = Effect.fnUntraced(function* ({ ino, text, mtimeMs }: Seen, held: Set<string>) {
  if (text === null) return false;
  const pid = Number.parseInt(text, 10);
  if (Number.isInteger(pid) && pid > 0) {
    const lock = `${ino} ${mtimeMs} ${pid}`;
    if (held.has(lock)) return !(yield* (yield* Processes).isAlive(pid));
    if ((yield* ranAt(pid, mtimeMs)) === false) return true;
    held.add(lock);
    return false;
  }
  return (yield* Clock.currentTimeMillis) - mtimeMs > EMPTY_MS;
});

/** Makes the lock and says how it looks, or null if another process has one there. */
const make = (path: string) =>
  Effect.map(createFile(path, `${process.pid}\n`, { mode: 0o600 }), (isMine) =>
    isMine ? look(path) : null,
  );

/**
 * Takes a stale lock away, or a stale reaper, and says whether it did.
 * Only one process at a time may, or the second would take the lock that came after it.
 */
const reap = Effect.fnUntraced(function* (path: string, stale: Seen, held: Set<string>) {
  const reaper = `${path}.reap`;
  const other = look(reaper);
  if (other) {
    if (!(yield* isStale(other, held))) return false;
    yield* unlinkIfStill(reaper, other);
    return true;
  }
  const own = yield* make(reaper);
  if (!own) return false;
  yield* unlinkIfStill(path, stale);
  yield* unlinkIfStill(reaper, own);
  return true;
});

/**
 * Runs `use` for one process at a time, and as long as it has the lock.
 * Only `use` and the sleep can be interrupted, so nobody leaves with the lock in hand.
 */
export const withLock = <A, E, R>({ path, name, timeoutMs }: Lock, use: Effect.Effect<A, E, R>) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      yield* onDisk(() => mkdirSync(dirname(path), { recursive: true }));
      const deadline = (yield* Clock.currentTimeMillis) + timeoutMs;
      const held = new Set<string>();
      for (;;) {
        if ((yield* Clock.currentTimeMillis) >= deadline) {
          return yield* new LockBusy({ name, path });
        }
        const seen = look(path);
        if (!seen) {
          const own = yield* make(path);
          if (own) return yield* restore(use).pipe(Effect.ensuring(unlinkIfStill(path, own)));
        } else if ((yield* isStale(seen, held)) && (yield* reap(path, seen, held))) {
          continue;
        }
        yield* restore(Effect.sleep(LOOK_AGAIN_MS));
      }
    }),
  );
