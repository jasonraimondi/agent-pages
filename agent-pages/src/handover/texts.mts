import { shellQuote } from '../../unread.mts';
import type { Place } from './place.mts';
import type { Handover, Outcome } from './record.mts';

/** Why an agent may not act on a desk in a place. */
export const REFUSALS: Partial<Record<Place, string>> = {
  replaced:
    'another session has this desk now, so do nothing on it or for its work, and start no ea-page wait',
  watching:
    'you offered this desk to a fresh EA, so do nothing on it until ea-page wait prints the outcome',
  taking:
    'this desk is not yours yet: read the note that ea-page next names, then run ea-page wait, which takes the desk',
  closed: 'this desk is being handed to a fresh EA, so nobody else may act on it now',
  out: 'you handed this desk to a fresh EA, so you are out of it',
  stopped: 'the handover to you is over, and the desk is not yours',
};

const about = (tokens: number) => (Math.round(tokens / 1000) * 1000).toLocaleString('en');

export function howToHandOver(dir: string, { tokens }: Handover): string {
  const desk = shellQuote(dir);
  return `Your memory is full (about ${about(tokens)} tokens), so the page asks you to hand this desk over to a fresh EA. This is no message of the user. From now on start no new helper, also not for a new request: answer him yourself, and say that the next EA starts it. Stop no helper to get done sooner. Keep ea-page wait ${desk} running in the background, and answer what comes. When all that you started has ended (subagents, background commands, terminals): (1) Write a handoff note to the notebook with the handoff skill. It has to hold all that the next EA needs: each workstream, what he authorized, what is not done. (2) Check what the page cannot see: that nothing detached still runs, such as a nohup process, a terminal started with --no-parent, or a cloud task. (3) Run in the foreground: ea-page handover ${desk} <note>. It stops your wait, which then ends with code 143, and it refuses while something still runs. (4) Run ea-page wait ${desk} in the background again. It prints the outcome. Until then do nothing, on the desk or outside it: no brief, no reply, no message, no commit, no push.`;
}

export const howToLeave =
  'A fresh EA has taken this desk over, so you are out of it. Do nothing more on the desk or for its work, start no ea-page wait, and end your turn. If the page started this terminal, it ends it. If not, the page asks the user to close it, or closes it itself when he has set that.';

export const howToStop = (why: string) =>
  `The handover to you is over: ${why}. Another EA goes on, and the desk is not yours. Do nothing on the desk or for its work, start no ea-page wait, and end your turn.`;

/** `taker` is the other session that has the desk now, if one has. */
export function howToGoOn(
  dir: string,
  { why, offered }: Outcome,
  taker: string | undefined,
): string {
  const desk = shellQuote(dir);
  const next = taker
    ? `${taker[0].toUpperCase()}${taker.slice(1)}. Do nothing more on the desk or for its work, start no ea-page wait, and end your turn.`
    : `The desk is still yours, so go on as before: run ea-page next ${desk}, and run ea-page wait ${desk} in the background again.${offered ? ' Tell the user on the desk that the handover failed, and why. You are not asked again.' : ''}`;
  return `The handover was called off: ${why}. ${next}`;
}

/** The lines of `ea-page next`. */
export const lines = {
  handOver: (dir: string, hand: Handover) => `do hand this desk over: ${howToHandOver(dir, hand)}`,
  watch: (dir: string) =>
    `wait for the outcome of your handover: run ea-page wait ${shellQuote(dir)} in the background if none runs, and do nothing else`,
  takeOver: (dir: string, { note }: Handover) =>
    `do take this desk over: read ${note}, then run ea-page wait ${shellQuote(dir)} in the background, which takes the desk. Start it once only, and run ea-page next ${shellQuote(dir)} until it no longer prints this line. Do nothing else before that`,
  calledOff: ({ why }: Outcome) =>
    `note the handover was called off: ${why}. The desk is still yours`,
  tookOver: ({ note }: Handover) =>
    `do reply on the desk that you took it over, once you have read the note of the EA before you: ${note}`,
};
