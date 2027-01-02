import { accessSync, closeSync, constants, openSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import * as Effect from 'effect/Effect';
import { refusalFor } from '../../../ea/handover.ts';
import { approvalIn, takeApproval } from '../../../ea/server.ts';
import { ME, NOBODY } from '../../../new-ticket.mjs';
import { home } from '../../../store.ts';
import { shellQuote } from '../../../unread.ts';
import { isTaken } from '../../answers/approvals.ts';
import { printTaken } from '../../run.ts';
import { withLock } from '../../waiting/lock.ts';
import { ofThisMachine, Processes } from '../../waiting/processes.ts';
import { hasFlag, positional, UsageError } from '../arguments.ts';
import type { Command } from '../cli.ts';
import { caller, deskDir } from './desk.ts';

export const approved: Command = (args) => {
  const isCreating = hasFlag(args, '--create');
  const [dirArg, number, key, folder] = positional(args, 4);
  if (!/^\d+$/.test(number)) throw new UsageError('<submission> is a number, such as 3');
  if (!/^[\w.-]+\/[\w.-]+$/.test(key)) throw new UsageError('the item is <workstream>/<question>');
  // No id holds a "+", so no two approvals share a file.
  const file = join(resolve(folder), `${Number(number)}+${key.replace('/', '+')}.md`);
  const argsFile = file.replace(/md$/, 'args.sh');
  /** The files that this run made. One that was there belongs to another run. */
  const made: string[] = [];
  const make = (path: string, text: string) => {
    closeSync(openSync(path, 'wx'));
    made.push(path);
    writeFileSync(path, text);
  };
  const makeArgs = (linearArgs: string[], setup = '') =>
    make(argsFile, `${setup}args=(${linearArgs.map(shellQuote).join(' ')})\n`);
  const run = printTaken(() => {
    // Before any check, so that no refusal leaves a text that he took back. Files of a used approval belong to its create.
    if (!isTaken(resolve(dirArg), Number(number), key)) {
      for (const old of [file, argsFile]) rmSync(old, { force: true });
    }
    const dir = deskDir(dirArg);
    const refusal = refusalFor(dir, caller());
    if (refusal) throw new Error(refusal);
    // The EA pastes the printed paths between single quotes, and JSON prints these characters in another way.
    if (/['"\\\p{Cc}]/u.test(file)) {
      throw new Error(
        'the path of this folder has a quote, a backslash or a control character, which breaks the next command. The approval is as it was: run this again with another folder',
      );
    }
    // An approval is good for one create, so it is not used up for files that cannot be written.
    accessSync(resolve(folder), constants.W_OK | constants.X_OK);
    const approval = approvalIn(dir, Number(number), key);
    if ('title' in approval) {
      const { text, title, team, state, person, note, submissionNote } = approval;
      if (isCreating) {
        try {
          make(file, text);
          makeArgs(
            [
              `--title=${title}`,
              `--description-file=${file}`,
              `--team=${team}`,
              `--state=${state}`,
              ...(person === NOBODY ? [] : [`--assignee=${person === ME ? '@me' : person}`]),
              '--no-use-default-template',
              '--no-input',
            ],
            'export LINEAR_ISSUE_CREATE_ASSIGN_SELF=never\n',
          );
          // Last, because an approval that is used up without its files costs the user a second question.
          takeApproval(dir, Number(number), key, title);
        } catch (err) {
          for (const path of made) rmSync(path, { force: true });
          throw err;
        }
      }
      const shown = { file, argsFile, title, team, state, person, note, submissionNote };
      return JSON.stringify(shown, null, 2);
    }
    if (isCreating) throw new UsageError('--create is only for a new ticket');
    const { comment, ...update } = approval;
    make(file, comment);
    if (update.to) makeArgs([`--state=${update.to}`]);
    return JSON.stringify({ file, ...(update.to && { argsFile }), ...update }, null, 2);
  });
  const lock = join(home(), 'approved', `${basename(file)}.lock`);
  return withLock({ path: lock, name: 'another run on this approval', timeoutMs: 2_000 }, run).pipe(
    Effect.catchTag('LockBusy', ({ message }) =>
      Effect.fail(new Error(`${message}. Post or create nothing, and run this again`)),
    ),
    Effect.provideService(Processes, ofThisMachine),
  );
};
