import type { Commands } from '../cli.ts';
import { approved } from './approved.ts';
import { brief, fold, makeTicket, moveTicket, progress, reply } from './pushing.ts';
import { list, log, next, open, tickets } from './reading.ts';
import { close, handover, wait } from './waiting.ts';

export const commands: Commands = {
  next,
  brief,
  reply,
  progress,
  fold,
  approved,
  tickets,
  'make-ticket': makeTicket,
  'move-ticket': moveTicket,
  wait,
  handover,
  close,
  log,
  list,
  open,
};
