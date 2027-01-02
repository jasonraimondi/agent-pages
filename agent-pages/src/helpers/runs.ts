import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as Effect from 'effect/Effect';
import { z } from 'zod';
import { home, readJson, writeJson } from '../../store.ts';
import { matchesWaiter } from '../../waiter.ts';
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

export const writeRun = (dir: string, run: Run) =>
  writeJson(join(folderOf(dir), `${run.id}.json`), run);

/** The runs of a desk, the first one first. */
export function runsOf(dir: string): Run[] {
  if (!existsSync(folderOf(dir))) return [];
  return readdirSync(folderOf(dir))
    .filter((name) => name.endsWith('.json'))
    .sort()
    .flatMap((name) => Run.safeParse(readJson(join(folderOf(dir), name))).data ?? []);
}

/** Whether a run goes on. The helper can outlive a command that was killed. */
const isRunning = ({ record, until, command, helper }: Run): boolean =>
  !record &&
  Date.now() < Date.parse(until) &&
  [command, helper].some((process) => process && matchesWaiter(process.pid, process.at) !== false);

export const runningOn = (dirs: string[], family: Family): Run[] =>
  dirs.flatMap(runsOf).filter((run) => run.family === family && isRunning(run));

/** Says which helpers work for a desk, or nothing. Herdr does not show one whose command was killed. */
export function busyHelpers(dir: string): string | undefined {
  const running = runsOf(dir).filter(isRunning);
  if (!running.length) return undefined;
  const named = running.map(({ family, task }) => `${family} on ${task}`).join(', ');
  return `helpers still work for this desk: ${named}`;
}

/** Writes the file of a run that begins, unless its plan has no place left. */
export const takePlace = (dirs: string[], dir: string, run: Run) =>
  withLock(
    { path: join(home(), 'helpers.lock'), name: 'lock of the helpers', timeoutMs: LOCK_MS },
    Effect.sync(() => {
      if (runningOn(dirs, run.family).length >= MOST_ON_A_PLAN) return false;
      writeRun(dir, run);
      return true;
    }),
  ).pipe(Effect.provideService(Processes, ofThisMachine));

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
