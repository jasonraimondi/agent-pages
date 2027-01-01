import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { dirId, home, readJson } from '../../store.mts';
import { shellQuote } from '../../unread.mts';
import { onDisk, replaceFile, sweepDrafts } from '../files.mts';
import { StartUnknown, WaitRuns } from './errors.mts';
import { withLock } from './lock.mts';
import { Processes } from './processes.mts';
import { type LiveWaiter, readRecord, type Target, type WaiterRecord } from './record.mts';
import { afterEvent, isOpen, sentOn, type StopEvent, type Stopping } from './stopping.mts';

/** Linux works a start time out from the boot time, which can put it a second or so late. */
const START_TOLERANCE_MS = 2_000;
const LOCK_TIMEOUT_MS = 5_000;
const LOOK_AGAIN_MS = 25;

export type Options = { replace: boolean; target: Target };

export const folderOf = (dir: string) => join(home(), 'waiters', dirId(dir));

/** The files that commands write in the folder of a desk. */
const OWN_FILES = /^(\d+\.json|waiter\.lock(\.reap)?)$/;

const recordOf = (folder: string, pid: number) => join(folder, `${pid}.json`);

export const remember = (folder: string, own: WaiterRecord) =>
  Effect.andThen(
    onDisk(() => mkdirSync(folder, { recursive: true })),
    replaceFile(recordOf(folder, process.pid), `${JSON.stringify(own, null, 2)}\n`),
  );

export const forget = (folder: string, pid: number) =>
  Effect.ignore(onDisk(() => rmSync(recordOf(folder, pid), { force: true })));

/**
 * Checks whether `pid` is still the waiter recorded at `startedAt`.
 * Gives `false` if the process is gone or the PID was reused by a newer process,
 * `true` if the start time matches, or `null` if nobody can tell it.
 */
export const matches = Effect.fnUntraced(function* (pid: number, startedAt: string) {
  const processes = yield* Processes;
  const recordedMs = Date.parse(startedAt);
  if (!Number.isFinite(recordedMs) || !(yield* processes.isAlive(pid))) {
    return false;
  }
  const started = yield* processes.startOf(pid);
  return started === null ? null : started <= recordedMs + START_TOLERANCE_MS;
});

function pidsIn(folder: string): number[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((f) => /^\d+\.json$/.test(f))
    .map((f) => Number.parseInt(f, 10))
    .sort((a, b) => a - b);
}

/** The live waits that run on a desk or session now, sweeping any dead or PID-reused records left behind. */
export const liveOn = Effect.fnUntraced(function* (dir: string) {
  const folder = folderOf(dir);
  const live: LiveWaiter[] = [];
  for (const pid of pidsIn(folder)) {
    const waiter = readRecord(pid, readJson(recordOf(folder, pid)));
    if ((yield* matches(pid, waiter.startedAt)) === false) {
      yield* forget(folder, pid);
    } else live.push(waiter);
  }
  return live;
});

const lookAt = ({ pid, startedAt }: LiveWaiter) =>
  Effect.map(matches(pid, startedAt), (match): StopEvent => {
    if (match === null) return 'startUnknown';
    return match ? 'foundAlive' : 'foundGone';
  });

const stopOne = Effect.fnUntraced(function* (folder: string, waiter: LiveWaiter) {
  const processes = yield* Processes;
  let state: Stopping = 'running';
  let deadline = Infinity;
  for (;;) {
    let event = yield* lookAt(waiter);
    // One that ends in the middle of a look has no start time either.
    if (event === 'startUnknown' && state === 'asked') {
      event = yield* lookAt(waiter);
    }
    const now = yield* Clock.currentTimeMillis;
    let next: Stopping = afterEvent(state, event);
    if (next === state && now >= deadline) {
      next = afterEvent(state, 'timeRanOut');
    }
    const sent = next === state ? undefined : sentOn[next];
    if (sent) {
      yield* processes.send(waiter.pid, sent.signal);
      deadline = now + sent.ms;
    }
    state = next;
    if (!isOpen(state)) break;
    yield* Effect.sleep(LOOK_AGAIN_MS);
  }
  if (state === 'unverified') return yield* new StartUnknown({ waiter });
  if (state === 'gone') yield* forget(folder, waiter.pid);
});

/** Stops these waits on a desk: asks each to end, and kills one that does not. */
export const stop = (dir: string, waiters: readonly LiveWaiter[]) => {
  const folder = folderOf(dir);
  return Effect.forEach(waiters, (waiter) => stopOne(folder, waiter), {
    concurrency: 'unbounded',
    discard: true,
  });
};

/**
 * Makes this process the one that waits on `dir`, refusing when another wait is already running unless `replace` is true.
 * `record` notes it, and no other process can come in between.
 */
export const acquire = <E, R>(
  dir: string,
  { replace, target }: Options,
  record: Effect.Effect<void, E, R>,
) => {
  const folder = folderOf(dir);
  return withLock(
    { path: join(folder, 'waiter.lock'), name: 'waiter lock', timeoutMs: LOCK_TIMEOUT_MS },
    Effect.gen(function* () {
      const processes = yield* Processes;
      yield* sweepDrafts(folder, OWN_FILES, (pid) => processes.isAlive(pid));
      const live = yield* liveOn(dir);
      const waiters = live.filter(({ pid }) => pid !== process.pid);
      if (waiters.length && !replace) {
        return yield* new WaitRuns({ target, waiters });
      }
      yield* stop(dir, waiters);
      yield* record;
    }),
  );
};

function sayStopped(dir: string, target: Target): void {
  const again = `${target === 'desk' ? 'ea-page next' : 'grill-page log'} ${shellQuote(dir)}`;
  console.error(
    `this wait was stopped. Unless you did that, another session can have this ${target} now. If it was printing an answer, run ${again} to find that again`,
  );
}

/**
 * A wait as a whole: its record is there while `use` runs, and goes however that ends.
 * One that gets a SIGTERM in that time says so at once, before the command that it runs in can end the process.
 */
export const whileWaiting = <A, E, R>(
  dir: string,
  options: Options,
  own: WaiterRecord,
  use: Effect.Effect<A, E, R>,
) => {
  const folder = folderOf(dir);
  const onStop = () => sayStopped(dir, options.target);
  const record = Effect.andThen(
    Effect.sync(() => process.prependOnceListener('SIGTERM', onStop)),
    remember(folder, own),
  );
  return acquire(dir, options, record).pipe(
    Effect.andThen(use),
    Effect.ensuring(Effect.sync(() => process.off('SIGTERM', onStop))),
    Effect.ensuring(forget(folder, process.pid)),
  );
};
