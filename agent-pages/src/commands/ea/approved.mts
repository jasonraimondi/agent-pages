import { accessSync, constants, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { refusalFor } from '../../../ea/handover.mts';
import { approvalIn, takeApproval } from '../../../ea/server.mts';
import { ME, NOBODY } from '../../../new-ticket.mjs';
import { shellQuote } from '../../../unread.mts';
import { printTaken } from '../../run.mts';
import { hasFlag, positional, UsageError } from '../arguments.mts';
import type { Command } from '../cli.mts';
import { caller, deskDir } from './desk.mts';

export const approved: Command = (args) => {
  const isCreating = hasFlag(args, '--create');
  const [dirArg, number, key, folder] = positional(args, 4);
  if (!/^\d+$/.test(number)) throw new UsageError('<submission> is a number, such as 3');
  if (!/^[\w.-]+\/[\w.-]+$/.test(key)) throw new UsageError('the item is <workstream>/<question>');
  // No id holds a "+", so no two approvals share a file.
  const file = join(resolve(folder), `${Number(number)}+${key.replace('/', '+')}.md`);
  const argsFile = file.replace(/md$/, 'args.sh');
  const writeArgs = (linearArgs: string[], setup = '') =>
    writeFileSync(argsFile, `${setup}args=(${linearArgs.map(shellQuote).join(' ')})\n`, {
      flag: 'wx',
    });
  return printTaken(() => {
    // Before any check, so that no refusal leaves a text that he took back.
    for (const old of [file, argsFile]) rmSync(old, { force: true });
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
        takeApproval(dir, Number(number), key, title);
        writeFileSync(file, text, { flag: 'wx' });
        writeArgs(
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
      }
      const shown = { file, argsFile, title, team, state, person, note, submissionNote };
      return JSON.stringify(shown, null, 2);
    }
    if (isCreating) throw new UsageError('--create is only for a new ticket');
    const { comment, ...update } = approval;
    writeFileSync(file, comment, { flag: 'wx' });
    if (update.to) writeArgs([`--state=${update.to}`]);
    return JSON.stringify({ file, ...(update.to && { argsFile }), ...update }, null, 2);
  });
};
