// The file that each run of a helper leaves in its desk. While it runs, it holds one of the places on its plan.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../http.mts';
import { home, readJson, writeJson } from '../store.mts';
import { matchesWaiter, withWaiterLock } from '../waiter.mts';
import type { Builder, Family, Kind } from './table.mts';

/** The most helpers on one plan at once, over all desks. */
export const MOST_ON_A_PLAN = 3;

export type HelperRecord = {
  status: 'done' | 'blocked' | 'failed' | 'limit';
  family: Family;
  model: string;
  summary: string;
  commits: string[];
  tests: string;
  openQuestions: string[];
  resumeId: string | null;
};

type Process = { pid: number; at: string };
export type Run = {
  id: string;
  task: string;
  kind: Kind;
  builtBy?: Builder;
  family: Family;
  model: string;
  cwd: string;
  /** The command that waits for the helper. */
  command: Process;
  helper?: Process;
  /** When it is over at the latest, so that a process that nobody can look at holds no place for ever. */
  until: string;
  resumeId?: string;
  /** Once it is over. */
  record?: HelperRecord;
};

const folderOf = (dir: string) => join(dir, 'helpers');

export const writeRun = (dir: string, run: Run) => writeJson(join(folderOf(dir), `${run.id}.json`), run);

/** The runs of a desk, the first one first. */
export function runsOf(dir: string): Run[] {
  if (!existsSync(folderOf(dir))) return [];
  return readdirSync(folderOf(dir)).filter((f) => f.endsWith('.json')).sort()
    .map((f) => readJson(join(folderOf(dir), f))).filter((run) => isRecord(run) && isRecord(run.command)) as Run[];
}

/** Whether a run goes on. The helper can outlive a command that was killed. */
export const isRunning = ({ record, until, command, helper }: Run): boolean =>
  !record && Date.now() < Date.parse(until) &&
  [command, helper].some((process) => process && matchesWaiter(process.pid, process.at) !== false);

export const runningOn = (dirs: string[], family: Family): Run[] =>
  dirs.flatMap((dir) => runsOf(dir)).filter((run) => run.family === family && isRunning(run));

/** Writes the file of a run that begins, unless its plan has no place left. */
export const takePlace = (dirs: string[], dir: string, run: Run): Promise<boolean> =>
  withWaiterLock(join(home(), 'helpers'), async () => {
    if (runningOn(dirs, run.family).length >= MOST_ON_A_PLAN) return false;
    writeRun(dir, run);
    return true;
  });

/** How long `ea-page next` tells of a helper that stopped without a record. */
const TELL_MS = 24 * 60 * 60_000;

/** What `ea-page next` says of the helpers of a desk. */
export function helperLines(dir: string): string[] {
  const runs = runsOf(dir);
  const isLast = (run: Run) => runs.findLast(({ task }) => task === run.task) === run;
  return runs.flatMap((run) => {
    const { family, model, task, kind, command, cwd, resumeId, record } = run;
    if (isRunning(run)) return [`note ${family} (${model}) works on ${task} (${kind}) since ${command.at}`];
    if (record || !isLast(run) || Date.now() - Date.parse(command.at) > TELL_MS) return [];
    return [`note ${family} stopped on ${task} (${kind}) without a record. Look at what it left in ${cwd}${resumeId ? `, and go on with --resume ${resumeId}` : ''}`];
  });
}
