import { useRef, useState, type MouseEvent } from 'react';
import { lostConnection } from '../../answer.mjs';
import { submitLabel } from '../../blank.mjs';
import type { Link } from '../../server.ts';
import { mayHaveArrived, noReply, SUBMIT_AGAIN } from '../shared/failures.tsx';
import { scrollBehavior } from '../shared/place.ts';
import { follow } from '../shared/requests.ts';
import {
  OUTDATED,
  requireUploaded,
  SLOW_MS,
  WAITS_FOR_SAVE,
  WAITS_FOR_SUBMIT,
} from '../shared/uploads.ts';
import { cards, noteCard } from './cards.ts';
import { draw } from './draw.tsx';
import { loadSession } from './sessions.ts';
import { isOver, PAGE, state, submitKey, type Refusal } from './state.ts';
import { messageOf, statusOf, type RoundData } from './types.ts';
import { ActionsView } from './Actions.view.tsx';

/** The first place in the round where the user must choose between his input and a newer answer. */
const nextChoice = (round: RoundData) =>
  document.querySelector<HTMLElement>(`section[data-round="${round.n}"] .conflict`);

function goToChoice(choice: HTMLElement | null) {
  if (!choice) return;
  const question = choice.closest<HTMLDetailsElement>('.question');
  if (question) question.open = true;
  choice.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  const focus = { preventScroll: true, focusVisible: true };
  choice.focus(focus);
}

const NOT_ARRIVED = {
  submitted: 'your answers did not reach the server. Submit again.',
  aborted: 'the server did not get it. Abort again.',
};

/** What the bar says of the Submit or Abort that failed. */
function refusal(refused: Refusal) {
  const { key, what, why, failedAt, status } = refused;
  const { lost } = state;
  if (lost?.key !== key) return `Not ${what}: ${why}`;
  if (!failedAt) return mayHaveArrived(lost.what === 'submitted' ? 'Submit' : 'Abort', what, why);
  return what === 'submitted'
    ? noReply(status ?? 0, 'Your answers may already be sent.', SUBMIT_AGAIN)
    : noReply(status ?? 0, 'The grill may already be aborted.');
}

// A second tap this soon is part of the first one.
const DOUBLE_TAP_MS = 500;
const ASKED_MS = 10_000;

type Props = {
  round: RoundData;
  answered: number;
  isAllBlank: boolean;
  blankHint: string;
  hint: string;
};

/** The end of an open round: what ends the whole grill, and the bar. */
export function Actions({ round, answered, isAllBlank, blankHint, hint }: Props) {
  const [confirming, setConfirming] = useState(false);
  const asked = useRef<{ at: number; timer?: ReturnType<typeof setTimeout> }>({ at: 0 });
  const [submitting, setSubmitting] = useState(false);
  const [isSlow, setSlow] = useState(false);
  const [waitsFor, setWaitsFor] = useState('');
  const own = [...cards].filter(([key]) => key.startsWith(round.n + '/')).map(([, card]) => card);
  const uploads = own.flatMap((card) => [...card.uploads]);
  // A round takes one Submit, so the name of the page is enough of a key.
  const body = { session: state.shown?.id, round: round.n, key: PAGE };
  async function end(link: Link | undefined, clickedAt: number, seen?: object) {
    if (!link) throw new Error('The round is closed.');
    state.endedHere = submitKey(round);
    state.endedAt = clickedAt;
    state.submittingCount += 1;
    state.refused = state.lost = null;
    try {
      await follow(link, { ...body, seen });
    } finally {
      state.submittingCount -= 1;
    }
  }
  /** Notes why a Submit or Abort failed. */
  async function fail(key: string, what: Refusal['what'], err: unknown) {
    const status = statusOf(err);
    const failedAt = lostConnection(err) ? ++state.clock : 0;
    if (status === 409) await loadSession();
    if (isOver(key)) return;
    if (failedAt) state.lost = { key, what, at: failedAt };
    else if (state.lost === null) state.endedHere = null;
    state.refused = {
      key,
      what,
      failedAt,
      status,
      why: status === 0 ? NOT_ARRIVED[what] : messageOf(err),
    };
    draw();
    // The session can show that one without an answer arrived. It can take long, so nothing waits for it.
    if (failedAt) void loadSession();
  }
  function stopAsking() {
    clearTimeout(asked.current.timer);
    setConfirming(false);
  }
  async function abort(e: MouseEvent<HTMLButtonElement>) {
    if (!confirming) {
      // Safari gives a button that is pressed no focus, and then nothing would tell that the user went elsewhere.
      e.currentTarget.focus();
      asked.current = { at: performance.now(), timer: setTimeout(stopAsking, ASKED_MS) };
      return setConfirming(true);
    }
    const now = performance.now();
    if (now - asked.current.at < DOUBLE_TAP_MS) {
      asked.current.at = now;
      return;
    }
    stopAsking();
    const key = submitKey(round);
    try {
      await end(round.links.abort, scrollY);
    } catch (err) {
      await fail(key, 'aborted', err);
    }
  }
  async function submit(e: MouseEvent<HTMLButtonElement>) {
    if (submitting) return;
    const button = e.currentTarget;
    const clickedAt = scrollY;
    const key = submitKey(round);
    setSubmitting(true);
    state.submittingCount += 1;
    const told = state.refused?.failures;
    state.refused = null;
    state.isOutdated = false;
    setWaitsFor(WAITS_FOR_SAVE);
    const slow = setTimeout(setSlow, SLOW_MS, true);
    const drafts = own.map((card) => card.draft);
    const requireChoice = () => {
      const choice = nextChoice(round);
      if (choice) throw new Error(`choose an answer for ${choice.dataset.name}`);
    };
    try {
      requireUploaded(own, told);
      requireChoice();
      await Promise.all(drafts.map((d) => d.save()));
      if (drafts.some((d) => d.pending())) {
        // It tells whether another page has a newer answer.
        await loadSession();
        requireChoice();
        throw new Error('some answers did not save');
      }
      requireUploaded(own);
      if (state.isOutdated) throw new Error(OUTDATED);
      setWaitsFor(WAITS_FOR_SUBMIT);
      const note = noteCard(round);
      if (!note) throw new Error('The round is closed.');
      const { notes } = note.input;
      const inputs = Object.fromEntries(
        own.filter((card) => card.id).map((card) => [card.id, card.input]),
      );
      await end(round.links.submit, clickedAt, { notes, inputs });
    } catch (err) {
      await fail(key, 'submitted', err);
      setSubmitting(false);
      const { activeElement } = document;
      if (activeElement === button || activeElement === document.body)
        goToChoice(nextChoice(round));
    } finally {
      clearTimeout(slow);
      setSlow(false);
      state.submittingCount -= 1;
    }
  }
  const failed = state.refused?.key === submitKey(round) ? refusal(state.refused) : '';
  return (
    <ActionsView
      abort={abort}
      stopAsking={stopAsking}
      confirming={confirming}
      submit={submit}
      hint={hint}
      blankHint={blankHint}
      status={submitting && isSlow ? waitsFor : failed}
      uploads={uploads}
      submitting={submitting}
      label={isAllBlank ? 'Submit all blank' : submitLabel(answered, round.questions.length)}
    />
  );
}
