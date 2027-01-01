import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { flag, positional, runCli, UsageError } from '../client.mts';
import { Caller, placeOf, refusalFor } from '../ea/handover.mts';
import { claudePid } from '../ea/memory.mts';
import { deskDirs, hasBrief, requireSubmission, tenantOfDesk } from '../ea/server.mts';
import { tenantKey, tenantName, tenantOf } from '../tenant.mts';
import { saveYes } from './consent.mts';
import { readLimit } from './limits.mts';
import { Limits, pick } from './pick.mts';
import { runHelper } from './run.mts';
import { MOST_ON_A_PLAN, type Run, runningOn, runsOf, takePlace } from './runs.mts';
import { BUILDERS, type Choice, choicesFor, FAMILIES, type Family, isBuild, type Kind, KINDS, VENDORS } from './table.mts';

const USAGE = `usage:
  ea-helper limits
      Print what is left of each plan, in percent, and how many helpers run on it.
  ea-helper pick <desk> <kind> [--built-by gpt|claude]
      Print who gets work of this kind now, why, and the other choices. <kind> is
      ${KINDS.join(', ')}.
      A review needs --built-by, because another family than the builder does it.
  ea-helper run <desk> <task> <kind> --cwd <folder> --brief <file>
                [--built-by gpt|claude] [--as <family>[:<model>]]
  ea-helper run <desk> <task> <kind> --brief <file> --resume <resumeId>
      Give the work in <file> to a helper, wait until it ends, and print its record:
      { status, family, model, summary, commits, tests, openQuestions, resumeId }.
      Run it in the background. Exit 0 when the status is "done", 3 when it is
      "blocked", "failed" or "limit", and 1 when nothing was started.
      <folder> is a checkout of the repository of the desk. A helper that does not
      build only reads files there, so put a diff that it needs into a file. Only
      Claude builds for now.
      --as names the helper in place of the table: ${Object.keys(FAMILIES).join(', ')}.
      It starts also with little left of the plan, but never without a yes of the
      user for the vendor, or with nothing left.
      When ${MOST_ON_A_PLAN} helpers run on each plan that may do the work, it waits for a place.
      --resume goes on with an earlier run of this desk, in its folder.
  ea-helper allow <desk> ${VENDORS.join('|')} --submission <n>
      Store that the files of the repository of the desk may go to this vendor,
      on the yes that the user gave in submission <n> of the desk.`;

const families = Object.keys(FAMILIES) as Family[];

const print = (found: object) => {
  console.log(JSON.stringify(found, null, 2));
  return 0;
};

function oneOf<T extends string>(allowed: readonly T[], value: string | undefined, what: string): T {
  const found = allowed.find((one) => one === value);
  if (found === undefined) throw new UsageError(`${what} is one of ${allowed.join(', ')}`);
  return found;
}

function deskOf(arg: string): { dir: string; tenant: string } {
  const dir = resolve(arg);
  if (!hasBrief(dir)) throw new Error(`no brief in ${dir}`);
  const tenant = tenantOfDesk(dir);
  if (!tenant) throw new Error('this desk belongs to no repository, so no helper works for it');
  return { dir, tenant };
}

function requireDesk(dir: string): void {
  const me = new Caller(claudePid(), process.env.EA_HANDOVER);
  const refusal = placeOf(dir, me) === 'asked' ? 'you are asked to hand this desk over, so start no helper: the next EA does' : refusalFor(dir, me);
  if (refusal) throw new Error(refusal);
}

async function limits(args: string[]): Promise<number> {
  positional(args, 0);
  const dirs = deskDirs();
  return print(Object.fromEntries(await Promise.all(families.map(async (family) =>
    [family, { ...await readLimit(family), running: runningOn(dirs, family).length }]))));
}

function builder(args: string[]) {
  const value = flag(args, '--built-by');
  return value === undefined ? undefined : oneOf(BUILDERS, value, '--built-by');
}

/** A review needs the builder only where the table picks. */
function kindOf(value: string, builtBy: string | undefined, isNamed = false): Kind {
  const kind = oneOf(KINDS, value, '<kind>');
  if (kind === 'review' && !builtBy && !isNamed) throw new UsageError('a review needs --built-by gpt or --built-by claude');
  return kind;
}

async function pickFor(args: string[]): Promise<number> {
  const builtBy = builder(args);
  const [dirArg, kindArg] = positional(args, 2);
  const kind = kindOf(kindArg, builtBy);
  return print(await pick({ tenant: deskOf(dirArg).tenant, kind, builtBy }, new Limits(), deskDirs()));
}

function allow(args: string[]): number {
  const submission = flag(args, '--submission');
  const [dirArg, vendorArg] = positional(args, 2);
  const vendor = oneOf(VENDORS, vendorArg, '<vendor>');
  if (submission === undefined || !/^\d+$/.test(submission)) throw new UsageError('--submission takes the number of the submission that holds his yes');
  const { dir, tenant } = deskOf(dirArg);
  requireDesk(dir);
  requireSubmission(dir, Number(submission));
  saveYes(tenantKey(tenant), vendor, { desk: dir, submission: Number(submission), at: new Date().toISOString() });
  console.log(`The files of ${tenantName(tenant)} may go to ${vendor}, on submission ${Number(submission)}.`);
  return 0;
}

/** How long a helper may take. */
const READ_SECONDS = 30 * 60;
const BUILD_SECONDS = 3 * 60 * 60;
/** How much longer its file counts when nobody could end it. */
const GRACE_SECONDS = 5 * 60;
const LOOK_AGAIN_MS = 1_000;

function namedChoice(value: string, kind: Kind): Choice {
  const [name, ...rest] = value.split(':');
  const family = oneOf(families, name, '--as');
  const { models, usual } = FAMILIES[family];
  const inTable = kind === 'review' ? undefined : choicesFor(kind, undefined, () => undefined).find((choice) => choice.family === family);
  const model = rest.join(':') || inTable?.model || usual;
  if (!models.test(model)) throw new UsageError(`${model} is no model of ${family}`);
  return { family, model };
}

/** The run that `--resume` goes on with. The kind stays, so that a builder never reviews its own work. */
function earlierRun(dir: string, resumeId: string, kind: Kind): Run {
  const earlier = runsOf(dir).findLast((run) => run.resumeId === resumeId && run.record);
  if (!earlier) throw new Error(`no run of this desk that has ended has the id ${resumeId}`);
  if (earlier.kind !== kind) throw new Error(`that run was a ${earlier.kind}, so it goes on as one. Start a fresh helper for a ${kind}`);
  return earlier;
}

async function run(args: string[]): Promise<number> {
  const [cwdArg, briefArg, as, resumeId] = ['--cwd', '--brief', '--as', '--resume'].map((name) => flag(args, name));
  const builtBy = builder(args);
  const [dirArg, task, kindArg] = positional(args, 3);
  if (!/^[\w.-]+$/.test(task)) throw new UsageError('<task> is the id of a task, a workstream or a request');
  const kind = kindOf(kindArg, builtBy, Boolean(as || resumeId));
  if (!briefArg) throw new UsageError('--brief takes the file with the work');
  if (resumeId ? cwdArg || as : !cwdArg) throw new UsageError('give --cwd for a new run. An earlier one keeps its folder and its model, so give neither --cwd nor --as with --resume');
  const brief = readFileSync(briefArg, 'utf8');
  const { dir, tenant } = deskOf(dirArg);
  const earlier = resumeId ? earlierRun(dir, resumeId, kind) : undefined;
  const named = earlier ? { family: earlier.family, model: earlier.model } : as ? namedChoice(as, kind) : undefined;
  const cwd = earlier?.cwd ?? resolve(cwdArg!);
  if (tenantOf(cwd) !== tenant) throw new Error(`${cwd} is not in the repository of this desk (${tenant}), and a yes of the user holds for one repository`);

  const seconds = Number(process.env.EA_HELPER_SECONDS) || (isBuild(kind) ? BUILD_SECONDS : READ_SECONDS);
  const left = new Limits();
  let isTold = false;
  for (;;) {
    requireDesk(dir);
    const { family, model, reason, waits } = await pick({ tenant, kind, builtBy, named }, left, deskDirs());
    const at = new Date();
    const session = resumeId ?? randomUUID();
    const begun: Run = {
      id: `${at.getTime()}-${process.pid}`, task, kind, ...(builtBy && { builtBy }), family, model, cwd,
      command: { pid: process.pid, at: at.toISOString() },
      until: new Date(at.getTime() + (seconds + GRACE_SECONDS) * 1000).toISOString(),
      // `agy` names its conversation itself, at the end.
      ...((resumeId || FAMILIES[family].harness !== 'agy') && { resumeId: session }),
    };
    if (!waits && await takePlace(deskDirs(), dir, begun)) {
      console.error(`${family} (${model}) begins: ${reason}`);
      const record = await runHelper(dir, begun, brief, { seconds, session, isResumed: Boolean(resumeId) });
      print(record);
      return record.status === 'done' ? 0 : 3;
    }
    if (waits && !isTold) console.error(`it waits for a place on the plan of ${family}: ${reason}`);
    isTold ||= Boolean(waits);
    await sleep(LOOK_AGAIN_MS);
  }
}

await runCli('ea-helper', USAGE, { limits, pick: pickFor, run, allow }, { hasServer: false });
