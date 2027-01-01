import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { HttpError, isRecord } from '../../http.mts';
import { DamagedFile } from '../../store.mts';
import { createFile, type DiskRefused, onDisk, replaceFile, sweepDrafts } from '../files.mts';
import { ofThisMachine } from '../waiting/processes.mts';
import type { Asked } from './asked.mts';
import { claimable, type Round } from './round.mts';
import { afterEvent, type RoundEvent } from './stages.mts';

export const roundPath = (dir: string, n: number) => join(dir, 'rounds', `${n}.json`);
const markerPath = (dir: string, n: number) => join(dir, 'rounds', `${n}.delivered`);
const OWN_FILES = /^\d+\.(json|delivered)$/;

/** Whether a folder holds a grill. */
export const hasRound = (dir: string) => existsSync(roundPath(dir, 1));

/**
 * The sync of a folder can fail once the file is in place. To report that would show a saved answer as unsent, or keep
 * a claimed one from being printed.
 */
const unlessThere = (path: string, text: string, write: Effect.Effect<boolean, DiskRefused>) =>
  Effect.catchTag(write, 'DiskRefused', (refused) =>
    onDisk(() => readFileSync(path, 'utf8') === text).pipe(
      Effect.orElseSucceed(() => false),
      Effect.flatMap((isThere) => (isThere ? Effect.succeed(true) : Effect.fail(refused))),
    ),
  );

const textOf = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

export function replaceJson(path: string, value: unknown) {
  const text = textOf(value);
  return Effect.asVoid(unlessThere(path, text, Effect.as(replaceFile(path, text), true)));
}

const createSaved = (path: string, text: string) => unlessThere(path, text, createFile(path, text));

/** Fills fields that rounds written by older versions lack. */
export const readRound = (dir: string, n: number): Effect.Effect<Round, DamagedFile> => {
  const path = roundPath(dir, n);
  return Effect.try({
    try: () => {
      const round = JSON.parse(readFileSync(path, 'utf8')) as Round;
      if (!isRecord(round) || !Array.isArray(round.questions)) throw new Error('it holds no round');
      return round;
    },
    catch: (err) => new DamagedFile(path, (err as Error).message),
  }).pipe(
    Effect.map((round) => {
      round.notes ??= '';
      for (const q of round.questions) q.draft.unclear ??= false;
      return round;
    }),
  );
};

export const latestRound = Effect.fnUntraced(function* (dir: string) {
  const folder = join(dir, 'rounds');
  if (!existsSync(folder)) return null;
  const files = yield* onDisk(() => readdirSync(folder));
  const numbers = files.filter((f) => /^\d+\.json$/.test(f)).map((f) => Number.parseInt(f, 10));
  return numbers.length === 0 ? null : yield* readRound(dir, Math.max(...numbers));
});

export const allRounds = Effect.fnUntraced(function* (dir: string) {
  const rounds: Round[] = [];
  for (let n = 1; existsSync(roundPath(dir, n)); n++) rounds.push(yield* readRound(dir, n));
  return rounds;
});

/** The round that an event is for, which fails when the round does not take it now. */
export const roundFor = Effect.fnUntraced(function* (dir: string, n: unknown, event: RoundEvent) {
  if (typeof n !== 'number')
    return yield* Effect.fail(new HttpError(400, '"round" must be a number'));
  if (!existsSync(roundPath(dir, n)))
    return yield* Effect.fail(new HttpError(404, `no round ${n}`));
  const round = yield* readRound(dir, n);
  if (afterEvent(round.status, event)) return round;
  return yield* Effect.fail(new HttpError(409, `round ${n} is already ${round.status}`));
});

/** Whether this Submit ended the round already, so that one sent again after a lost reply succeeds. */
export const isSubmittedBy = Effect.fnUntraced(function* (dir: string, n: unknown, key: unknown) {
  if (typeof n !== 'number' || typeof key !== 'string' || !existsSync(roundPath(dir, n)))
    return false;
  return (yield* readRound(dir, n)).submitKey === key;
});

export const writeRound = (dir: string, round: Round) =>
  replaceJson(roundPath(dir, round.n), round);

/** Gives false when another server made a round of that number first. */
export const writeAsked = Effect.fnUntraced(function* (dir: string, { round, appended }: Asked) {
  if (appended) return yield* Effect.as(writeRound(dir, round), true);
  const path = roundPath(dir, round.n);
  yield* onDisk(() => mkdirSync(dirname(path), { recursive: true }));
  yield* sweepDrafts(dirname(path), OWN_FILES, (pid) => ofThisMachine.isAlive(pid));
  return yield* createSaved(path, textOf(round));
});

const isDelivered = (dir: string) => (round: Round) =>
  round.delivered !== false || existsSync(markerPath(dir, round.n));

/** The submitted rounds that no `wait` has printed. */
export const unreadRounds = (dir: string) =>
  Effect.map(allRounds(dir), (rounds) =>
    rounds.filter((r) => r.status === 'submitted' && !isDelivered(dir)(r)),
  );

export const claimableRounds = (dir: string) =>
  Effect.map(allRounds(dir), (rounds) => claimable(rounds, isDelivered(dir)));

/** Claims the oldest of them. Creating `<n>.delivered` guarantees that only one waiter wins each round. */
export const claimRound = Effect.fnUntraced(function* (dir: string) {
  for (const round of yield* claimableRounds(dir)) {
    const at = new Date(yield* Clock.currentTimeMillis).toISOString();
    if (!(yield* createSaved(markerPath(dir, round.n), `${at}\n`))) continue;
    // The claim is made, so a failure here must not keep the answers from being printed.
    yield* Effect.ignore(writeRound(dir, { ...round, delivered: true }));
    return round;
  }
  return null;
});
