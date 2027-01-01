import { clockTime, duration } from './conversation-types.ts';
import { plural } from './desk.ts';
import { viewAt } from './brief.ts';
import { ea } from './loading.ts';
import type { Agent, BriefView } from './types.ts';
import type { Memory } from '../../ea/memory.ts';

const about = (n: number) => (Math.round(n / 1000) * 1000).toLocaleString();

/** How the change from a full EA to a fresh one goes, and the status whose mark it borrows. */
export function handoverLine(news: NonNullable<Agent['handover']>) {
  const full = (tokens: number) =>
    `Your EA’s memory is nearly full (about ${about(tokens)} tokens)`;
  switch (news.state) {
    case 'asked':
      return {
        text: `${full(news.tokens)}. When its helpers are done, a fresh EA replaces it. ${news.isLate ? 'This has already taken more than an hour, because your EA is still busy. ' : ''}You need to do nothing.`,
      };
    case 'cannot':
      return {
        mark: 'unread',
        text: `${full(news.tokens)}, and this page cannot replace it: ${news.why}`,
      };
    case 'taken': {
      const { silent, close, links } = news;
      return {
        mark: silent ? 'unread' : 'done',
        text: `A fresh EA took over at ${clockTime(news.at)}.${silent ? ` It has written nothing here yet. Look at it in Herdr on your Mac (${silent}).` : ''}${
          !close
            ? ''
            : links?.close
              ? ` The old one has no more work on this desk, but its tab in Herdr is still open (${close}). Closing it ends that session, also if you went on to use it, and loses text that you typed there and did not send.`
              : ` The old one has no more work on this desk. You can close its tab in Herdr on your Mac (${close}).`
        }`,
      };
    }
    case 'failed':
      return {
        text: `The change to a fresh EA failed at ${clockTime(news.at)}: ${news.why}. ${news.lost ? 'This page starts another one.' : 'Your EA goes on as before, and this page does not try again with it.'} You need to do nothing.`,
      };
  }
}

/** How full the memory of the EA is. It names no share, because Claude Code records the size at which it cuts only once it has. */

function memoryLine({ tokens, cuts, cutFrom }: Memory) {
  const times = cuts === 1 ? 'once' : `${cuts} times`;
  if (tokens === null) return `EA memory: cut down ${times}, new size not known yet.`;
  const last = cutFrom ? `, ${cuts === 1 ? 'at' : 'last at'} ${about(cutFrom)}` : '';
  return `EA memory: about ${about(tokens)} tokens, ${cuts ? `cut down ${times}${last}` : 'never cut down'}.`;
}

/** Whether the EA has too much on its hands. */

export function meter(brief: BriefView) {
  const doing = brief.workstreams
    .flatMap((ws) => ws.tasks)
    .filter((t) => t.state === 'doing').length;
  return [
    ea?.memory ? memoryLine(ea.memory) : ea?.memory === null ? 'EA memory: not known.' : null,
    doing ? `${plural(doing, 'task', 'tasks')} in progress.` : 'No tasks in progress.',
    brief.oldest
      ? `Your oldest open message or answer has waited ${duration(brief.now + performance.now() - viewAt - Date.parse(brief.oldest))}.`
      : brief.oldest === null
        ? 'No message or answer of yours is open.'
        : null,
  ]
    .filter(Boolean)
    .join(' ');
}
