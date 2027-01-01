import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as Effect from 'effect/Effect';
import { announce, call, ensureServer } from '../../../client.mts';
import { briefWarnings, parseBrief, unbegunTickets } from '../../../ea/brief.mts';
import { deskPath, requireSubmission, tenantOfDesk } from '../../../ea/server.mts';
import { detectPane } from '../../../hosts.mts';
import { readTickets } from '../../../local-tickets.mts';
import { pageUrls } from '../../../store.mts';
import { tenantKey, tenantOf } from '../../../tenant.mts';
import { failThrown, fromPromise } from '../../run.mts';
import { flag, hasFlag, positional, pushFolder, readJsonFile, UsageError } from '../arguments.mts';
import { type Command, printWarnings } from '../cli.mts';
import { deskDir, submissionNumbers, whoAmI } from './desk.mts';

/** The states of the open tickets on this Mac by number, or none while they cannot be read. */
function ticketStates(dir: string): Map<string, string> {
  const tenant = tenantOfDesk(dir);
  try {
    const open = tenant ? readTickets(tenantKey(tenant)).open : [];
    return new Map(open.map(({ number, state }) => [number, state]));
  } catch {
    return new Map();
  }
}

function baseNumber(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) throw new UsageError('--base takes a brief number');
  return Number(value);
}

/** What the agent should know of items that the user had touched, by the field in which the server lists them. */
const TOUCHED: Record<string, (key: string) => string> = {
  kept: (key) =>
    `"${key}" is off the brief, but the user had typed text there and not sent it. The page keeps that text for him. It is no answer: if you still need one, ask again.`,
  laterDropped: (key) =>
    `"${key}" is off the brief, but the user had put it off to answer later. If you still need his answer, push it again word for word, and it is under Later as before.`,
  laterReworded: (key) =>
    `the user had put off "${key}", and its new words wait on him again. Change the words of such an item only when you ask for something else.`,
  laterAgain: (key) =>
    `"${key}" is on the brief again in the words that the user put off, so it is still under Later and does not wait on him. If you ask it anew, change its words.`,
};

export const brief: Command = (args) => {
  const repo = flag(args, '--repo');
  const base = baseNumber(flag(args, '--base'));
  const handled = submissionNumbers(flag(args, '--handled'));
  const [dirArg, file] = positional(args, 2);
  const tenant = tenantOf(pushFolder(repo));
  const dir = resolve(dirArg);
  for (const n of handled) requireSubmission(dir, n);
  const content = readJsonFile(file);
  return Effect.gen(function* () {
    const info = yield* ensureServer;
    const pushed = yield* call(info, 'ea/api/push', {
      dir,
      tenant,
      agentPane: detectPane(process.env),
      ...whoAmI(),
      ...(base !== undefined && { base }),
      ...(handled.length && { handled }),
      brief: content,
    });
    printWarnings(() => [
      ...briefWarnings(content),
      ...unbegunTickets(parseBrief(content), ticketStates(dir)),
    ]);
    for (const [field, warningOn] of Object.entries(TOUCHED)) {
      for (const key of (pushed[field] as string[] | undefined) ?? []) {
        console.error(`warning: ${warningOn(key)}`);
      }
    }
    const urls = yield* fromPromise(() => pageUrls(info, deskPath(dir)));
    console.log(urls.join('\n'));
    console.log(`Brief ${String(pushed.brief)}`);
    yield* announce(info, deskPath(dir));
    return 0;
  }).pipe(failThrown);
};

/** Sends what this EA did on the desk `dirArg` to the server, and gives its answer. */
const send = Effect.fnUntraced(function* (
  path: string,
  dirArg: string,
  fields: Record<string, unknown>,
) {
  const info = yield* ensureServer;
  const dir = deskDir(dirArg);
  const agentPane = detectPane(process.env);
  return yield* call(info, path, { dir, agentPane, ...whoAmI(), ...fields });
}, failThrown);

const sendEntry = (dirArg: string, entry: Record<string, unknown>) =>
  Effect.map(send('ea/api/entry', dirArg, entry), () => {
    console.log('Saved, and open pages show it.');
    return 0;
  });

export const reply: Command = (args) => {
  const handled = submissionNumbers(flag(args, '--handled'));
  const [dir, workstream, file] = positional(args, 3);
  const text = readFileSync(file, 'utf8');
  return sendEntry(dir, { kind: 'message', workstream, text, handled });
};

export const progress: Command = (args) => {
  const handled = submissionNumbers(flag(args, '--handled'));
  const [dir, workstream, text] = positional(args, 3);
  return sendEntry(dir, { kind: 'progress', workstream, text, handled });
};

export const fold: Command = (args) => {
  const [dir, workstream, into] = positional(args, 3);
  return sendEntry(dir, { kind: 'fold', workstream, into });
};

const sendTicket = Effect.fnUntraced(function* (dirArg: string, ticket: Record<string, unknown>) {
  const { number, state, title, file } = yield* send('ea/api/ticket', dirArg, ticket);
  console.log([number, state, JSON.stringify(title), file].join('\t'));
  return 0;
}, failThrown);

export const makeTicket: Command = (args) => {
  const isHere = hasFlag(args, '--here');
  const isNotInLinear = hasFlag(args, '--not-in-linear');
  const [dir, workstream, file] = positional(args, 3);
  const [title, ...text] = readFileSync(file, 'utf8').trim().split('\n');
  return sendTicket(dir, {
    workstream,
    title,
    text: text.join('\n').trim(),
    isHere,
    isNotInLinear,
  });
};

export const moveTicket: Command = (args) => {
  const isAsked = hasFlag(args, '--he-asked');
  if (args.length !== 3 && args.length !== 4) throw new UsageError('expected 3 or 4 argument(s)');
  const [dir, number, state, text] = args;
  return sendTicket(dir, { number, state, text, isAsked });
};
