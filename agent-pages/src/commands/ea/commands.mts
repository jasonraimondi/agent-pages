import type { Commands } from '../cli.mts';
import { approved } from './approved.mts';
import { brief, fold, makeTicket, moveTicket, progress, reply } from './pushing.mts';
import { list, log, next, open, tickets } from './reading.mts';
import { close, handover, wait } from './waiting.mts';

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
