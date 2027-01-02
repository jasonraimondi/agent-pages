import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import * as Effect from 'effect/Effect';
import { z } from 'zod';
import { home, readJson, writeJson } from '../../store.ts';
import { matchesWaiter } from '../../waiter.ts';
import { attempt } from '../waiting/command.ts';
import { withLock } from '../waiting/lock.ts';
import { ofThisMachine, Processes } from '../waiting/processes.ts';
import { BUILDERS, FAMILY_NAMES, type Family, KINDS, MOST_ON_A_PLAN } from './table.ts';

const LOCK_MS = 10_000;

const HelperRecord = z.object({
  status: z.enum(['done', 'blocked', 'failed', 'limit']),
  family: z.enum(FAMILY_NAMES),
  model: z.string(),
  summary: z.string(),
  commits: z.array(z.string()),
  tests: z.string(),
  openQuestions: z.array(z.string()),
  resumeId: z.string().nullable(),
});
export type HelperRecord = z.infer<typeof HelperRecord>;

const Process = z.object({ pid: z.number(), at: z.string() });
const Run = z.object({
  id: z.string(),
  task: z.string(),
  kind: z.enum(KINDS),
  builtBy: z.enum(BUILDERS).optional(),
  family: z.enum(FAMILY_NAMES),
  model: z.string(),
  cwd: z.string(),
  /** The command that waits for the helper. */
  command: Process,
  helper: Process.optional(),
  /** When it is over at the latest, so that a process that nobody can look at holds no place for ever. */
  until: z.string(),
  resumeId: z.string().optional(),
  /** Once it is over. */
  record: HelperRecord.optional(),
});
export type Run = z.infer<typeof Run>;

const folderOf = (dir: string) => join(dir, 'helpers');

const pathOf = (dir: string, run: Run) => join(folderOf(dir), `${run.id}.json`);

export const writeRun = (dir: string, run: Run) => writeJson(pathOf(dir, run), run);

/** Gives the place of a run back whose helper never started. */
export const dropRun = (dir: string, run: Run) => rmSync(pathOf(dir, run), { force: true });

/** The runs of a desk, the first one first. */
export function runsOf(dir: string): Run[] {
  if (!existsSync(folderOf(dir))) return [];
  return readdirSync(folderOf(dir))
    .filter((name) => name.endsWith('.json'))
    .sort()
    .flatMap((name) => Run.safeParse(readJson(join(folderOf(dir), name))).data ?? []);
}

/** Whether a run goes on. The helper can outlive a command that was killed. */
export const isRunning = ({ record, until, command, helper }: Run): boolean =>
  !record &&
  Date.now() < Date.parse(until) &&
  [command, helper].some((process) => process && matchesWaiter(process.pid, process.at) !== false);

export const runningOn = (dirs: string[], family: Family): Run[] =>
  dirs.flatMap(runsOf).filter((run) => run.family === family && isRunning(run));

/** Says which helpers work for a desk, or nothing. Herdr does not show one whose command was killed. */
export function busyHelpers(dir: string): string | undefined {
  const running = runsOf(dir).filter(isRunning);
  if (!running.length) return undefined;
  const named = running
    .map(
      ({ family, task, helper, command }) =>
        `${family} on ${task} (pid ${(helper ?? command).pid})`,
    )
    .join(', ');
  return `helpers still work for this desk: ${named}`;
}

export const stillRuns = (resumeId: string) =>
  new Error(`the run with the id ${resumeId} still runs, and a session gets one helper at a time`);

/** Runs `act` while no other process starts a helper or changes a yes. */
export const withHelpersLock = <A>(act: () => A) =>
  withLock(
    { path: join(home(), 'helpers.lock'), name: 'lock of the helpers', timeoutMs: LOCK_MS },
    attempt(act),
  ).pipe(Effect.provideService(Processes, ofThisMachine));

/**
 * Writes the file of a run that begins, unless its plan has no place left or `isAllowed` says no by now. It fails when
 * its session still has a helper.
 */
export const takePlace = (dirs: string[], dir: string, run: Run, isAllowed: () => boolean) =>
  withHelpersLock(() => {
    const { resumeId } = run;
    const isTaken = (other: Run) => other.resumeId === resumeId && isRunning(other);
    if (resumeId && dirs.flatMap(runsOf).some(isTaken)) throw stillRuns(resumeId);
    if (!isAllowed() || runningOn(dirs, run.family).length >= MOST_ON_A_PLAN) return false;
    writeRun(dir, run);
    return true;
  });

/** How long `ea-page next` tells of a helper that stopped without a record. */
const TELL_MS = 24 * 60 * 60_000;

/** What `ea-page next` says of the helpers of a desk. */
export function helperNotes(dir: string): string[] {
  const runs = runsOf(dir);
  return runs.flatMap((run) => {
    const { family, model, task, kind, command, cwd, resumeId, record } = run;
    if (isRunning(run)) {
      return [`note ${family} (${model}) works on ${task} (${kind}) since ${command.at}`];
    }
    const isLast = runs.findLast((other) => other.task === task) === run;
    if (record || !isLast || Date.now() - Date.parse(command.at) > TELL_MS) return [];
    const resume = resumeId ? `, and go on with --resume ${resumeId}` : '';
    return [
      `note ${family} stopped on ${task} (${kind}) without a record. Look at what it left in ${cwd}${resume}`,
    ];
  });
}
