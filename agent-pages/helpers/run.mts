// One run of a helper, from its start to its record. Whatever ends this command in an orderly way also ends the helper.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { which } from '../hosts.mts';
import { Answer, canList, type End, harnessOf, type Job, promptFor } from './harness.mts';
import { helperEnv } from './limits.mts';
import { type HelperRecord, type Run, writeRun } from './runs.mts';
import { isBuild } from './table.mts';

/** How long a helper gets to end by itself once it is told to. */
const LEAVE_MS = 5_000;

const LIMIT = /usage.?limit|(hit|reached) your .*limit|quota|rate.?limit|resource.?exhausted|\b429\b/i;

function git(cwd: string, ...args: string[]): string {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: Infinity }).trim();
  } catch {
    return '';
  }
}

type Ended = { code: number | null; stopped?: string };

/** Runs the helper with files in place of pipes, so that its input is closed and its output never stalls it. */
function runToEnd(job: Job, files: Record<'prompt' | 'printed' | 'complaint', string>, onStart: (pid: number) => void): Promise<Ended> {
  const { bin, args, cwd } = harnessOf(job).start(job);
  const program = which(bin);
  if (!program) throw new Error(`${bin} is not installed`);
  const stdio = [openSync(files.prompt, 'r'), openSync(files.printed, 'w'), openSync(files.complaint, 'w')];
  return new Promise((resolve, reject) => {
    // A group of its own, so that what the helper started ends with it.
    const child = spawn(program, args, { cwd, env: helperEnv(), stdio, detached: true });
    stdio.forEach((file) => closeSync(file));
    let stopped: string | undefined;
    let force: NodeJS.Timeout | undefined;
    const signalAll = (signal: NodeJS.Signals) => {
      try { process.kill(-child.pid!, signal); } catch {}
    };
    const stop = (why: string) => {
      if (stopped) return;
      stopped = why;
      signalAll('SIGTERM');
      force = setTimeout(() => signalAll('SIGKILL'), LEAVE_MS);
    };
    const onSignal = () => stop('it was stopped');
    const limit = setTimeout(() => stop('it did not end in time'), job.seconds * 1000);
    for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(name, onSignal);
    child.once('error', reject);
    child.once('exit', (code) => {
      clearTimeout(limit);
      clearTimeout(force);
      if (stopped) signalAll('SIGKILL');
      resolve({ code, stopped });
    });
    if (child.pid) onStart(child.pid);
  });
}

function recordOf(end: End): Pick<HelperRecord, 'status' | 'summary' | 'tests' | 'openQuestions'> {
  const nothing = { tests: '', openQuestions: [] };
  if (end.kind === 'error') return { status: LIMIT.test(end.message) ? 'limit' : 'failed', summary: end.message, ...nothing };
  if (end.kind === 'refused') return { status: 'blocked', summary: `It stopped at a step that is refused to it: ${end.what}.`, ...nothing };
  const { data } = Answer.safeParse(end.answer);
  if (!data) return { status: 'failed', summary: `Its answer is not in the form that was asked for: ${end.text || JSON.stringify(end.answer) || 'it is empty'}`, ...nothing };
  return { ...data, openQuestions: [...data.openQuestions, ...end.refused.map((step) => `This step was refused to it: ${step}`)] };
}

/** Runs the helper of `run`, whose file is in the desk already, and keeps the record there. */
export async function runHelper(dir: string, run: Run, brief: string, { seconds, session, isResumed }: Pick<Job, 'seconds' | 'session' | 'isResumed'>): Promise<HelperRecord> {
  const scratch = mkdtempSync(join(tmpdir(), 'ea-helper-run-'));
  const { kind, family, model, cwd } = run;
  let now = run;
  const keep = (more: Partial<Run>) => {
    now = { ...now, ...more };
    writeRun(dir, now);
  };
  const finish = (part: Pick<HelperRecord, 'status' | 'summary' | 'tests' | 'openQuestions'>, commits: string[] = []): HelperRecord => {
    const record = { status: part.status, family, model, summary: part.summary, commits, tests: part.tests, openQuestions: part.openQuestions, resumeId: now.resumeId ?? null };
    keep({ record });
    return record;
  };
  try {
    const folder = join(scratch, 'work');
    mkdirSync(folder);
    const names = canList(run) ? '' : git(cwd, '-c', 'core.quotePath=false', 'ls-files', '--cached', '--others', '--exclude-standard');
    const fileList = names && join(folder, 'files.txt');
    if (fileList) writeFileSync(fileList, names);
    const job: Job = { kind, family, model, cwd, folder, ...(fileList && { fileList }), seconds, session, isResumed };
    const files = { prompt: join(scratch, 'prompt.md'), printed: join(scratch, 'printed'), complaint: join(scratch, 'complaint') };
    writeFileSync(files.prompt, promptFor(job, run.task, brief));
    const before = git(cwd, 'rev-parse', 'HEAD');
    const { code, stopped } = await runToEnd(job, files, (pid) => keep({ helper: { pid, at: new Date().toISOString() } }));
    const commits = isBuild(kind) && before ? git(cwd, 'log', '--reverse', '--format=%h %s', `${before}..HEAD`).split('\n').filter(Boolean) : [];
    const { session: told, ...end } = harnessOf(job).read({ code, printed: readFileSync(files.printed, 'utf8'), complaint: readFileSync(files.complaint, 'utf8') });
    if (told) keep({ resumeId: told });
    return finish(stopped ? { status: 'failed', summary: `The run is not done: ${stopped}.`, tests: '', openQuestions: [] } : recordOf(end), commits);
  } catch (err) {
    finish({ status: 'failed', summary: (err as Error).message, tests: '', openQuestions: [] });
    throw err;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
