import { resolve } from 'node:path';
import { Caller } from '../../../ea/handover.mts';
import { claudePid } from '../../../ea/memory.mts';
import { hasBrief } from '../../../ea/server.mts';
import { UsageError } from '../arguments.mts';

export function deskDir(arg: string): string {
  const dir = resolve(arg);
  if (!hasBrief(dir)) throw new Error(`no brief in ${dir}`);
  return dir;
}

/** What tells the server which agent this is. */
export const whoAmI = () => ({ pid: claudePid(), start: process.env.EA_HANDOVER });
export const caller = () => new Caller(claudePid(), process.env.EA_HANDOVER);

/** The value of `--handled`. */
export function submissionNumbers(list: string | undefined): number[] {
  if (list === undefined) return [];
  if (!/^\d+(,\d+)*$/.test(list)) {
    throw new UsageError('--handled takes submission numbers, such as 3 or 3,4');
  }
  return list.split(',').map(Number);
}
