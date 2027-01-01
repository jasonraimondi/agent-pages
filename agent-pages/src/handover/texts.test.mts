import { assert, it } from '@effect/vitest';
import type { Handover, Outcome } from './record.mts';
import { howToGoOn, howToHandOver, howToLeave, howToStop, lines, REFUSALS } from './texts.mts';

const dir = '/desks/the roof';
const from = { pid: 7, at: '2026-01-02T03:04:05.000Z', terminal: 't1' };
const hand: Handover = {
  h: 1,
  from,
  own: true,
  tokens: 262_400,
  askedAt: '2026-01-02T03:04:06.000Z',
  note: '/notes/handoff.md',
};
const end: Outcome = {
  h: 1,
  outcome: 'called off',
  at: '2026-01-02T03:04:07.000Z',
  from,
  own: true,
  offered: false,
  why: 'nobody took the desk',
};

const request =
  "Your memory is full (about 262,000 tokens), so the page asks you to hand this desk over to a fresh EA. This is no message of the user. From now on start no new helper, also not for a new request: answer him yourself, and say that the next EA starts it. Stop no helper to get done sooner. Keep ea-page wait '/desks/the roof' running in the background, and answer what comes. When all that you started has ended (subagents, background commands, terminals): (1) Write a handoff note to the notebook with the handoff skill. It has to hold all that the next EA needs: each workstream, what he authorized, what is not done. (2) Check what the page cannot see: that nothing detached still runs, such as a nohup process, a terminal started with --no-parent, or a cloud task. (3) Run in the foreground: ea-page handover '/desks/the roof' <note>. It stops your wait, which then ends with code 143, and it refuses while something still runs. (4) Run ea-page wait '/desks/the roof' in the background again. It prints the outcome. Until then do nothing, on the desk or outside it: no brief, no reply, no message, no commit, no push.";

it('says to agents, word for word', () => {
  assert.deepStrictEqual(REFUSALS, {
    replaced:
      'another session has this desk now, so do nothing on it or for its work, and start no ea-page wait',
    watching:
      'you offered this desk to a fresh EA, so do nothing on it until ea-page wait prints the outcome',
    taking:
      'this desk is not yours yet: read the note that ea-page next names, then run ea-page wait, which takes the desk',
    closed: 'this desk is being handed to a fresh EA, so nobody else may act on it now',
    out: 'you handed this desk to a fresh EA, so you are out of it',
    stopped: 'the handover to you is over, and the desk is not yours',
  });
  const taker = 'another session (t7) has this desk now';
  assert.deepStrictEqual(
    {
      howToHandOver: howToHandOver(dir, hand),
      howToLeave,
      howToStop: howToStop('another EA took the desk'),
      calledOffWhenAsked: howToGoOn(dir, end, undefined),
      calledOffWhenOffered: howToGoOn(dir, { ...end, offered: true }, undefined),
      calledOffWithTaker: howToGoOn(dir, { ...end, offered: true }, taker),
    },
    {
      howToHandOver: request,
      howToLeave:
        'A fresh EA has taken this desk over, so you are out of it. Do nothing more on the desk or for its work, start no ea-page wait, and end your turn. If the page started this terminal, it ends it. If not, the page asks the user to close it, or closes it itself when he has set that.',
      howToStop:
        'The handover to you is over: another EA took the desk. Another EA goes on, and the desk is not yours. Do nothing on the desk or for its work, start no ea-page wait, and end your turn.',
      calledOffWhenAsked:
        "The handover was called off: nobody took the desk. The desk is still yours, so go on as before: run ea-page next '/desks/the roof', and run ea-page wait '/desks/the roof' in the background again.",
      calledOffWhenOffered:
        "The handover was called off: nobody took the desk. The desk is still yours, so go on as before: run ea-page next '/desks/the roof', and run ea-page wait '/desks/the roof' in the background again. Tell the user on the desk that the handover failed, and why. You are not asked again.",
      calledOffWithTaker:
        'The handover was called off: nobody took the desk. Another session (t7) has this desk now. Do nothing more on the desk or for its work, start no ea-page wait, and end your turn.',
    },
  );
  assert.deepStrictEqual(
    {
      handOver: lines.handOver(dir, hand),
      watch: lines.watch(dir),
      takeOver: lines.takeOver(dir, hand),
      calledOff: lines.calledOff(end),
      tookOver: lines.tookOver(hand),
    },
    {
      handOver: `do hand this desk over: ${request}`,
      watch:
        "wait for the outcome of your handover: run ea-page wait '/desks/the roof' in the background if none runs, and do nothing else",
      takeOver:
        "do take this desk over: read /notes/handoff.md, then run ea-page wait '/desks/the roof' in the background, which takes the desk. Start it once only, and run ea-page next '/desks/the roof' until it no longer prints this line. Do nothing else before that",
      calledOff: 'note the handover was called off: nobody took the desk. The desk is still yours',
      tookOver:
        'do reply on the desk that you took it over, once you have read the note of the EA before you: /notes/handoff.md',
    },
  );
});
