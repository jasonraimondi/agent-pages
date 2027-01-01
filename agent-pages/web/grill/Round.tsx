import type { MouseEvent } from 'react';
import { actualInput, conflicts } from '../../answer.mjs';
import { pastTally } from '../../blank.mjs';
import {
  cards,
  noteCard,
  noteKey,
  questionCard,
  questionKey,
  settledCard,
  settledKey,
  unansweredIn,
} from './cards.ts';
import { draw } from './draw.tsx';
import { isOpen, state, unread } from './state.ts';
import type { RoundData } from './types.ts';
import { RoundView } from './Round.view.tsx';

/** The title of a round without that of the grill, which stands above it. */
function newInTitle({ n, title }: RoundData) {
  const [topic, own] = [state.shown?.topic ?? title, title].map((text) =>
    text.trim().replace(/\s+/g, ' '),
  );
  const [whole, part] = [topic, own].map((text) => text.toLowerCase());
  if (part === whole) return `Round ${n}`;
  if (part.startsWith(whole))
    return /^(?::| [-–—|·]) (.+)/.exec(own.slice(topic.length))?.[1] ?? title;
  if (part.endsWith(whole))
    return /(.+?)(?::| [-–—|·]) $/.exec(own.slice(0, -topic.length))?.[1] ?? title;
  return title;
}

export function Round({ round, before }: { round: RoundData; before: number }) {
  const open = isOpen(round);
  const unanswered = open ? unansweredIn(round) : [];
  const vetoed = round.settled.filter((s) => actualInput(settledCard(round, s)).vetoed).length;
  const unsettled = open
    ? round.questions.filter(
        (q) => conflicts(questionCard(round, q)).length && !unanswered.includes(q),
      )
    : [];
  const answered = round.questions.length - unanswered.length - unsettled.length;
  const isAllBlank =
    open &&
    !vetoed &&
    round.questions.length > 0 &&
    unanswered.length === round.questions.length &&
    noteCard(round)?.input.notes.trim() === '';
  // A narrow bar keeps only what becomes of blank questions, and the page shows the vetoes above the bar.
  const blankHint = unanswered.length ? 'Blank questions come back next round.' : '';
  const hint = open && vetoed ? `${vetoed} vetoed.` : '';
  const folded = !open && !state.unfolded.has(round.n);
  // Input that never reached the server stays in view, because this page is the only place that has it.
  const hidden = (...keys: string[]) =>
    folded && !keys.some((key) => cards.get(key)?.draft.unsaved());
  const past = open ? '' : pastTally(round);
  const title = newInTitle(round);
  function toggle(e: MouseEvent<HTMLButtonElement>) {
    const button = e.currentTarget;
    if (folded) state.unfolded.add(round.n);
    else state.unfolded.delete(round.n);
    draw();
    button.scrollIntoView({ block: 'nearest' });
  }
  const news = unread();
  return (
    <RoundView
      round={round}
      before={before}
      open={open}
      folded={folded}
      title={title}
      past={past}
      unreadMessage={news?.late.includes(round.n) ? news.message : undefined}
      toggle={toggle}
      hiddenSettled={hidden(...round.settled.map((s) => settledKey(round, s)))}
      hiddenQuestions={round.questions.map((q) => hidden(questionKey(round, q)))}
      hiddenNote={hidden(noteKey(round))}
      answered={answered}
      isAllBlank={isAllBlank}
      blankHint={blankHint}
      hint={hint}
    />
  );
}
