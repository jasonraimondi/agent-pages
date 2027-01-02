import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as Effect from 'effect/Effect';
import { placeOf, refusalFor } from '../../ea/handover.ts';
import { deskDirs, requireSubmission, tenantOfDesk } from '../../ea/server.ts';
import { tenantKey, tenantName, tenantOf } from '../../tenant.ts';
import { readSubmission } from '../answers/files.ts';
import { saveYes } from '../helpers/consent.ts';
import { pick, refusalOf } from '../helpers/pick.ts';
import { readPlans } from '../helpers/plans.ts';
import { runHelper } from '../helpers/run.ts';
import { isRunning, type Run, runningOn, runsOf, stillRuns, takePlace } from '../helpers/runs.ts';
import {
  BUILDERS,
  type Choice,
  choicesFor,
  FAMILIES,
  FAMILY_NAMES,
  isBuild,
  type Kind,
  KINDS,
  VENDORS,
} from '../helpers/table.ts';
import { failThrown, print } from '../run.ts';
import { flag, positional, UsageError } from './arguments.ts';
import type { Command, Commands } from './cli.ts';
import { caller, deskDir } from './ea/desk.ts';

/** How long a helper may take. */
const READ_SECONDS = 30 * 60;
const BUILD_SECONDS = 3 * 60 * 60;
/** How much longer its file counts when nobody could end it. */
const GRACE_SECONDS = 5 * 60;
const LOOK_AGAIN_MS = 1_000;

const printJson = (found: object) => print(JSON.stringify(found, null, 2));

function oneOf<T extends string>(allowed: readonly T[], value: string | undefined, what: string) {
  const found = allowed.find((one) => one === value);
  if (found === undefined) throw new UsageError(`${what} is one of ${allowed.join(', ')}`);
  return found;
}

function deskOf(arg: string): { dir: string; tenant: string } {
  const dir = deskDir(arg);
  const tenant = tenantOfDesk(dir);
  if (!tenant) throw new Error('this desk belongs to no repository, so no helper works for it');
  return { dir, tenant };
}

function requireDesk(dir: string): void {
  const me = caller();
  if (placeOf(dir, me) === 'asked') {
    throw new Error('you are asked to hand this desk over, so start no helper: the next EA does');
  }
  const refusal = refusalFor(dir, me);
  if (refusal) throw new Error(refusal);
}

function builder(args: string[]) {
  const value = flag(args, '--built-by');
  return value === undefined ? undefined : oneOf(BUILDERS, value, '--built-by');
}

/** A review needs the builder only where the table picks. */
function kindOf(value: string, builtBy: string | undefined, isNamed = false): Kind {
  const kind = oneOf(KINDS, value, '<kind>');
  if (kind === 'review' && !builtBy && !isNamed) {
    throw new UsageError('a review needs --built-by gpt or --built-by claude');
  }
  return kind;
}

const limits: Command = (args) => {
  positional(args, 0);
  return Effect.gen(function* () {
    const leftOf = yield* readPlans;
    const dirs = deskDirs();
    const found = yield* Effect.forEach(FAMILY_NAMES, (family) =>
      Effect.map(leftOf(family), (left) => [
        family,
        { ...left, running: runningOn(dirs, family).length },
      ]),
    );
    yield* printJson(Object.fromEntries(found));
    return 0;
  }).pipe(failThrown);
};

const pickFor: Command = (args) => {
  const builtBy = builder(args);
  const [dirArg, kindArg] = positional(args, 2);
  const kind = kindOf(kindArg, builtBy);
  return Effect.gen(function* () {
    const { tenant } = deskOf(dirArg);
    yield* printJson(yield* pick({ tenant, kind, builtBy }, yield* readPlans, deskDirs()));
    return 0;
  }).pipe(failThrown);
};

const allow: Command = (args) => {
  const submission = flag(args, '--submission');
  const [dirArg, vendorArg] = positional(args, 2);
  const vendor = oneOf(VENDORS, vendorArg, '<vendor>');
  if (submission === undefined || !/^\d+$/.test(submission)) {
    throw new UsageError('--submission takes the number of the submission that holds his yes');
  }
  const n = Number(submission);
  return Effect.gen(function* () {
    const { dir, tenant } = deskOf(dirArg);
    requireDesk(dir);
    requireSubmission(dir, n);
    const at = new Date().toISOString();
    const { submittedAt } = readSubmission(dir, n).submission;
    yield* saveYes(tenantKey(tenant), vendor, { desk: dir, submission: n, at }, submittedAt);
    console.log(`The files of ${tenantName(tenant)} may go to ${vendor}, on submission ${n}.`);
    return 0;
  }).pipe(failThrown);
};

function namedChoice(value: string, kind: Kind): Choice {
  const [name, ...rest] = value.split(':');
  const family = oneOf(FAMILY_NAMES, name, '--as');
  const { models, usual } = FAMILIES[family];
  const inTable = choicesFor(kind).find((choice) => choice.family === family);
  const model = rest.join(':') || inTable?.model || usual;
  if (!models.test(model)) throw new UsageError(`${model} is no model of ${family}`);
  return { family, model };
}

/** The run that `--resume` goes on with. The kind stays, so that a builder never reviews its own work. */
function earlierRun(dir: string, resumeId: string, kind: Kind): Run {
  const earlier = runsOf(dir).findLast((run) => run.resumeId === resumeId);
  if (!earlier) throw new Error(`no run of this desk has the id ${resumeId}`);
  if (isRunning(earlier)) throw stillRuns(resumeId);
  if (earlier.kind !== kind) {
    throw new Error(
      `that run was a ${earlier.kind}, so it goes on as one. Start a fresh helper for a ${kind}`,
    );
  }
  return earlier;
}

const run: Command = (args) => {
  const cwdArg = flag(args, '--cwd');
  const briefArg = flag(args, '--brief');
  const as = flag(args, '--as');
  const resumeId = flag(args, '--resume');
  const builtBy = builder(args);
  const [dirArg, task, kindArg] = positional(args, 3);
  if (!/^[\w.-]+$/.test(task)) {
    throw new UsageError('<task> is the id of a task, a workstream or a request');
  }
  const kind = kindOf(kindArg, builtBy, Boolean(as || resumeId));
  if (!briefArg) throw new UsageError('--brief takes the file with the work');
  if (resumeId ? cwdArg || as : !cwdArg) {
    throw new UsageError(
      'give --cwd for a new run. An earlier one keeps its folder and its model, so give neither --cwd nor --as with --resume',
    );
  }
  const asked = as ? namedChoice(as, kind) : undefined;
  const brief = readFileSync(briefArg, 'utf8');
  const seconds =
    Number(process.env.EA_HELPER_SECONDS) || (isBuild(kind) ? BUILD_SECONDS : READ_SECONDS);

  return Effect.gen(function* () {
    const { dir, tenant } = deskOf(dirArg);
    const earlier = resumeId ? earlierRun(dir, resumeId, kind) : undefined;
    const named = earlier ? { family: earlier.family, model: earlier.model } : asked;
    const cwd = earlier?.cwd ?? resolve(cwdArg!);
    if (tenantOf(cwd) !== tenant) {
      throw new Error(
        `${cwd} is not in the repository of this desk (${tenant}), and a yes of the user holds for one repository`,
      );
    }
    const leftOf = yield* readPlans;

    /** Runs the work once there is a place for it, and gives nothing when another run took that or the yes is gone. */
    const begin = ({ family, model, reason }: Choice & { reason: string }) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const now = Date.now();
          const session = resumeId ?? randomUUID();
          const begun: Run = {
            id: `${now}-${process.pid}`,
            task,
            kind,
            ...(builtBy && { builtBy }),
            family,
            model,
            cwd,
            command: { pid: process.pid, at: new Date(now).toISOString() },
            until: new Date(now + (seconds + GRACE_SECONDS) * 1000).toISOString(),
            // `agy` names its conversation itself, at the end.
            ...((resumeId || FAMILIES[family].harness !== 'agy') && { resumeId: session }),
          };
          // The user can take his yes back while a plan is looked up, the lock is waited for or the work is prepared.
          const isAllowed = () => !refusalOf(family, kind, tenant);
          if (!(yield* takePlace(deskDirs(), dir, begun, isAllowed))) return null;
          const announce = () => console.error(`${family} (${model}) begins: ${reason}`);
          const how = { seconds, session, isResumed: Boolean(resumeId) };
          const record = yield* runHelper(dir, begun, brief, how, isAllowed, announce, restore);
          if (!record) return null;
          yield* printJson(record);
          return record.status === 'done' ? 0 : 3;
        }),
      );

    let isTold = false;
    for (;;) {
      const choice = yield* pick({ tenant, kind, builtBy, named }, leftOf, deskDirs());
      // The page can ask for the desk while a plan is looked up.
      requireDesk(dir);
      if (choice.waits) {
        if (!isTold) {
          console.error(`it waits for a place on the plan of ${choice.family}: ${choice.reason}`);
        }
        isTold = true;
      } else {
        const code = yield* begin(choice);
        if (code !== null) return code;
      }
      yield* Effect.sleep(LOOK_AGAIN_MS);
    }
  }).pipe(failThrown);
};

export const commands: Commands = { limits, pick: pickFor, run, allow };
