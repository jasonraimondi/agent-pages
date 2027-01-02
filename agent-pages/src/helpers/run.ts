import { execFileSync, spawn } from 'node:child_process';
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Option from 'effect/Option';
import { which } from '../../hosts.ts';
import { failThrown } from '../run.ts';
import { attempt } from '../waiting/command.ts';
import { Answer, canList, type End, harnessOf, type Job, promptFor } from './harness.ts';
import { offspring } from './offspring.ts';
import { helperEnv } from './plans.ts';
import { dropRun, type HelperRecord, type Run, writeRun } from './runs.ts';
import { isBuild } from './table.ts';

/** How long a helper gets to end by itself once it is told to. */
const LEAVE_MS = 5_000;
const LOOK_MS = 10_000;

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

const LIMIT =
  /usage.?limit|(hit|reached) your .*limit|quota|rate.?limit|resource.?exhausted|\b429\b/i;

function git(cwd: string, ...args: string[]): string {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: Infinity,
    }).trim();
  } catch {
    return '';
  }
}

type Files = Record<'scratch' | 'prompt' | 'printed' | 'complaint', string>;

/**
 * Gives the exit code of the helper, or says that it may not start any more. Its files take the place of pipes, so that
 * its input is closed and its output never stalls it. Whatever interrupts this also ends the helper.
 */
const untilItEnds = (
  job: Job,
  files: Files,
  isAllowed: () => boolean,
  onStart: (pid: number) => void,
) =>
  Effect.callback<number | null | 'not allowed', Error>((resume) => {
    const { bin, args, cwd } = harnessOf(job).start(job);
    const program = which(bin);
    if (!program) return resume(Effect.fail(new Error(`${bin} is not installed`)));
    const started = offspring(files.scratch);
    const env = { ...helperEnv(), ...started.env };
    // Nothing slow may come between this and the start, or the user could take his yes back in that time.
    if (!isAllowed()) return resume(Effect.succeed('not allowed'));
    const stdio = [
      openSync(files.prompt, 'r'),
      openSync(files.printed, 'w'),
      openSync(files.complaint, 'w'),
    ];
    // A group of its own, so that what the helper started in it ends with it.
    const child = spawn(program, args, { cwd, env, stdio, detached: true });
    for (const file of stdio) closeSync(file);
    child.once('error', (err) => resume(Effect.fail(err)));
    const { pid } = child;
    if (pid === undefined) return;
    const signalAll = (signal: NodeJS.Signals) => {
      try {
        process.kill(-pid, signal);
      } catch {
        // Nothing of it is left.
      }
    };
    const killAll = () => {
      signalAll('SIGKILL');
      started.killAll();
    };
    started.follow(pid);
    const looking = setInterval(started.look, LOOK_MS);
    process.once('exit', killAll);
    child.once('exit', (code) => {
      clearInterval(looking);
      killAll();
      for (const name of SIGNALS) process.off(name, killAll);
      process.off('exit', killAll);
      resume(Effect.succeed(code));
    });
    onStart(pid);
    return Effect.callback<void>((left) => {
      if (child.exitCode !== null || child.signalCode !== null) return left(Effect.void);
      for (const name of SIGNALS) process.on(name, killAll);
      const force = setTimeout(killAll, LEAVE_MS);
      child.once('exit', () => {
        clearTimeout(force);
        left(Effect.void);
      });
      // The parents that tell what belongs to the helper are still there.
      started.look();
      signalAll('SIGTERM');
    });
  });

type Found = Pick<HelperRecord, 'status' | 'summary' | 'tests' | 'openQuestions'>;

const nothing = (status: HelperRecord['status'], summary: string): Found => ({
  status,
  summary,
  tests: '',
  openQuestions: [],
});

function foundIn(end: End): Found {
  if (end.kind === 'error') {
    return nothing(LIMIT.test(end.message) ? 'limit' : 'failed', end.message);
  }
  if (end.kind === 'refused') {
    return nothing('blocked', `It stopped at a step that is refused to it: ${end.what}.`);
  }
  const { data } = Answer.safeParse(end.answer);
  if (!data) {
    const said = end.text || JSON.stringify(end.answer) || 'it is empty';
    return nothing('failed', `Its answer is not in the form that was asked for: ${said}`);
  }
  const refused = end.refused.map((step) => `This step was refused to it: ${step}`);
  return { ...data, openQuestions: [...data.openQuestions, ...refused] };
}

/** The first signal interrupts the command. Without a listener the next one would end it and leave the helper or no record. */
const stay = () => {};

type Session = Pick<Job, 'seconds' | 'session' | 'isResumed'>;
type Restore = <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E>;

/**
 * Runs the helper of `run`, whose file is in the desk already, and keeps the record there. Only what `restore` gets can
 * be interrupted, and that leaves a record too. When `isAllowed` says no right before the start, it gives the place back
 * and gives null.
 */
export const runHelper = (
  dir: string,
  run: Run,
  brief: string,
  session: Session,
  isAllowed: () => boolean,
  announce: () => void,
  restore: Restore,
) =>
  Effect.acquireUseRelease(
    attempt(() => {
      const scratch = mkdtempSync(join(tmpdir(), 'ea-helper-run-'));
      for (const name of SIGNALS) process.on(name, stay);
      return scratch;
    }),
    (scratch) => {
      const { kind, family, model, cwd } = run;
      let now = run;
      const keep = (more: Partial<Run>) => {
        now = { ...now, ...more };
        writeRun(dir, now);
      };
      const finish = (found: Found, commits: string[] = []): HelperRecord => {
        const { status, summary, tests, openQuestions } = found;
        const resumeId = now.resumeId ?? null;
        const record = {
          status,
          family,
          model,
          summary,
          commits,
          tests,
          openQuestions,
          resumeId,
        };
        keep({ record });
        return record;
      };
      return Effect.gen(function* () {
        const folder = join(scratch, 'work');
        mkdirSync(folder);
        const names = canList(run)
          ? ''
          : git(
              cwd,
              '-c',
              'core.quotePath=false',
              'ls-files',
              '--cached',
              '--others',
              '--exclude-standard',
            );
        const fileList = names && join(folder, 'files.txt');
        if (fileList) writeFileSync(fileList, names);
        const job: Job = {
          kind,
          family,
          model,
          cwd,
          folder,
          ...(fileList && { fileList }),
          ...session,
        };
        const files = {
          scratch,
          prompt: join(scratch, 'prompt.md'),
          printed: join(scratch, 'printed'),
          complaint: join(scratch, 'complaint'),
        };
        writeFileSync(files.prompt, promptFor(job, run.task, brief));
        const before = git(cwd, 'rev-parse', 'HEAD');
        const started = (pid: number) => {
          keep({ helper: { pid, at: new Date().toISOString() } });
          announce();
        };
        const ended = yield* untilItEnds(job, files, isAllowed, started).pipe(
          Effect.timeoutOption(session.seconds * 1000),
          restore,
          Effect.exit,
        );
        const isStopped = Exit.isFailure(ended) && Cause.hasInterruptsOnly(ended.cause);
        if (Exit.isFailure(ended) && !isStopped) return yield* Effect.failCause(ended.cause);
        const code = Exit.isSuccess(ended) ? Option.getOrNull(ended.value) : null;
        if (code === 'not allowed') {
          dropRun(dir, run);
          return null;
        }
        const commits =
          isBuild(kind) && before
            ? git(cwd, 'log', '--reverse', '--format=%h %s', `${before}..HEAD`)
                .split('\n')
                .filter(Boolean)
            : [];
        const { session: told, ...end } = harnessOf(job).read({
          code,
          printed: readFileSync(files.printed, 'utf8'),
          complaint: readFileSync(files.complaint, 'utf8'),
        });
        if (told) keep({ resumeId: told });
        if (isStopped)
          return finish(nothing('failed', 'The run is not done: it was stopped.'), commits);
        if (Exit.isSuccess(ended) && Option.isNone(ended.value)) {
          return finish(nothing('failed', 'The run is not done: it did not end in time.'), commits);
        }
        return finish(foundIn(end), commits);
      }).pipe(
        failThrown,
        Effect.tapError((err) => attempt(() => finish(nothing('failed', err.message)))),
      );
    },
    (scratch) =>
      Effect.sync(() => {
        rmSync(scratch, { recursive: true, force: true });
        for (const name of SIGNALS) process.off(name, stay);
      }),
  );
