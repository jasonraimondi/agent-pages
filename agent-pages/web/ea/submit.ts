import {
  approvedText,
  changedInput,
  confirmSubmitted,
  conflicts,
  edited,
  locked,
  lostConnection,
  messageText,
  ready,
  sends,
  unsaved,
} from '../../answer.mjs';
import { readTicket } from '../../new-ticket.mjs';
import { follow, newKey } from '../shared/requests.ts';
import { holdStill } from '../shared/place.ts';
import { mayHaveArrived, noReply, SUBMIT_AGAIN } from '../shared/failures.tsx';
import {
  OUTDATED,
  requireUploaded,
  SLOW_MS,
  WAITS_FOR_SAVE,
  WAITS_FOR_SUBMIT,
} from '../shared/uploads.ts';
import { plural, tick, draw } from './desk.ts';
import { talk } from './messages.ts';
import { answers, overall, entriesOf, overallDraft } from './answers.ts';
import { isHolding, releaseHeld } from './conflicts.ts';
import { findConflict, goToChoice } from './navigation.ts';
import { view, viewAsked } from './brief.ts';
import { load } from './loading.ts';
import type { Answer, Submission, Refusal } from './types.ts';

export const DECLINES = ["Don't post", "Don't create"];

export let lastSent: string | null = null;
// The brief that `lastSent` tells of, and the composers that held a text when he submitted.
export let sentOn = 0;
export let typedAtSubmit: string[] = [];

// Why the last Submit failed, until the user changes something. One that got no answer has the time `failedAt`, and may
// have arrived until the page shows a view asked for later.
export let refused: Refusal | null = null;
// When the last Submit without an answer failed. Unlike `refused` it outlives what the user changes.
let lostAt = 0;
export let sending = false;
export let isSlow = false;
export let waitsFor = '';
// The last Submit that the user has not been told of as sent. A view that shows its key says that the server took it.
let submitted: Submission | null = null;
// Whether a view has changed what Submit sends since the user pressed it.
let isOutdated = false;

function seenSnapshot() {
  const drafts: Record<string, Answer['known']> = {};
  for (const ws of view!.workstreams) {
    for (const { key } of entriesOf(ws)) {
      const a = answers.get(key);
      if (!a || locked(a) || !a.hasServerDraft) continue;
      const { picked, notes, edit, unclear } = a.known;
      if (!sends(a, a.known)) continue;
      drafts[key] = { picked, notes, edit, unclear };
    }
  }
  return { notes: overall.known.notes, drafts };
}

export const anyConflict = () =>
  conflicts(overall).length > 0 || [...answers.values()].some((a) => conflicts(a).length > 0);
export const anyUnsaved = () =>
  overallDraft.unsaved() || [...answers.values()].some((a) => a.draft.unsaved());
export const anyFailing = () =>
  overallDraft.failing() || [...answers.values()].some((a) => a.draft.failing());
export const uploadTargets = () => [overall, ...answers.values()];
export const allUploads = () => uploadTargets().flatMap((a) => [...a.uploads]);

/** Says what went to the agent, once a reply or a view shows that the server took it. */
function tellSent() {
  const { at, keys } = submitted!;
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  sentOn = view!.n;
  typedAtSubmit = talk.typed();
  lastSent = `Sent ${keys.length ? plural(keys.length, 'answer', 'answers') : 'your note'} at ${time}.`;
  submitted = null;
  lostAt = 0;
  // A Submit that still waits for its saves goes on.
  if (waitsFor === WAITS_FOR_SUBMIT) sending = false;
  refused = null;
}

/** Whether the note is one that the server has not taken with a Submit. */
export const hasNoteToSubmit = () =>
  overall.input.notes.trim() !== '' &&
  (overall.known.notes !== '' || changedInput(overall).length > 0 || isHolding(overall));

/** Notes that the server took a Submit, because the view that shows it can take long. What he changed since is not part of it. */
function confirmTaken({ keys, notes }: Submission, isFromView = false) {
  const now = tick();
  for (const key of keys) {
    const answer = answers.get(key);
    if (answer?.isSubmitted && !unsaved(answer) && (!isFromView || answer.unsure))
      confirmSubmitted(answer, now);
  }
  if (
    overall.input.notes === notes &&
    changedInput(overall).length === 0 &&
    !isHolding(overall) &&
    (!isFromView || overall.unsure)
  ) {
    overall.known.notes = '';
    overall.confirmedAt.notes = now;
  }
}

const sentWhat = () => (submitted!.keys.length ? 'answers' : 'note');

/** Whether something that the last Submit was to send is still here to submit. */
function holdsSubmitted() {
  const { keys, notes } = submitted!;
  return (
    (notes.trim() !== '' && overall.input.notes.trim() !== '') ||
    keys.map((key) => answers.get(key)).some((a) => a && (ready(a) || conflicts(a).length > 0))
  );
}

/**
 * Whether the line about the Submit that failed has nothing left to tell: another page has sent the answers, or a push
 * has dropped them. When the server refused it, the line is the only one that says why dropped answers are gone.
 */
function isSettled() {
  if (!refused!.failedAt && !refused!.isByServer) return false;
  const isSent = (key: string) => answers.has(key) && locked(answers.get(key));
  return !holdsSubmitted() && (refused!.failedAt > 0 || submitted!.keys.every(isSent));
}

/** What the bar says of the Submit that failed. */
export function refusal() {
  if (lostAt < viewAsked) return 'Not submitted: ' + refused!.why;
  if (!refused!.failedAt) return mayHaveArrived('Submit', 'submitted', refused!.why);
  return noReply(refused!.status!, `Your ${sentWhat()} may already be sent.`, SUBMIT_AGAIN);
}

/** Runs before the field that he is in loses the focus. Losing it shows what another page saved there, too late for him to read. */
export function pressSubmit() {
  if (sending) return;
  isOutdated = [overall, ...answers.values()].some(isHolding);
}

export async function submit(e: Pick<MouseEvent, 'currentTarget' | 'detail'>) {
  if (sending) return;
  const button = e.currentTarget;
  // Taken before the saves, because a save can load a text from another tab that he has not seen.
  const edits = Object.fromEntries(
    [...answers].filter(([, a]) => edited(a)).map(([key, a]) => [key, a.edit!.text]),
  );
  // The text that he sees of each draft, because the server posts nothing that this page does not show.
  const drafts = [...answers.values()].filter((a) => a.item.draft && !locked(a));
  const shownText = (a: Answer) =>
    approvedText({ draft: a.item.draft }, a.editing && a.edit ? a.edit!.text : messageText(a));
  const lacks = (a: Answer) =>
    'title' in a.item.draft! ? !readTicket(shownText(a))?.title : !shownText(a).trim();
  const approves = Object.fromEntries(drafts.map((a) => [a.key, shownText(a)]));
  const emptied = drafts.find(
    (a) => a.picked.length > 0 && !a.picked.some((label) => DECLINES.includes(label)) && lacks(a),
  );
  const told = refused?.failures;
  let mine = null;
  sending = true;
  refused = null;
  // A click by keyboard has no press before it, which would have set this.
  if (e.detail === 0) isOutdated = false;
  isSlow = false;
  waitsFor = WAITS_FOR_SAVE;
  let slow = setTimeout(() => {
    isSlow = true;
    draw();
  }, SLOW_MS);
  draw();
  const unsent = [
    ...(conflicts(overall).length ? [] : [overallDraft]),
    ...[...answers.values()].filter((a) => conflicts(a).length === 0).map((a) => a.draft),
  ];
  try {
    requireUploaded(uploadTargets(), told);
    if (emptied)
      throw new Error(
        'title' in emptied.item.draft!
          ? 'the new ticket has no title.'
          : `the comment for ${emptied.item.draft!.ticket} is empty.`,
      );
    if (anyConflict()) {
      const choice = findConflict();
      throw new Error(
        choice ? `choose an answer for ${choice.dataset.name}` : 'resolve conflicts first',
      );
    }
    await Promise.all(unsent.map((d) => d.save()));
    if (
      overallDraft.pending() ||
      [...answers.values()].some((a) => a.draft.pending()) ||
      anyConflict()
    ) {
      await load({ resend: false });
      const choice = findConflict();
      throw new Error(
        choice ? `choose an answer for ${choice.dataset.name}` : 'some answers did not save',
      );
    }
    requireUploaded(uploadTargets());
    // A field that he is still in can show a text that the server no longer has.
    if (releaseHeld(null) || isOutdated) throw new Error(OUTDATED);
    const keys = [...answers].filter(([, a]) => ready(a)).map(([key]) => key);
    // A view that came in the meantime has shown that the server took the Submit he repeats.
    if (!submitted && keys.length === 0 && !hasNoteToSubmit()) {
      sending = false;
      draw();
      return;
    }
    for (const target of uploadTargets()) target.uploadError = '';
    // On a phone the focus stays in the field when he taps Submit.
    for (const key of keys) answers.get(key)!.isSubmitted = true;
    const body = { brief: view!.n, edits, approves, seen: seenSnapshot() };
    // The same answers without a save since are the same Submit, which the server must not take twice.
    const content = JSON.stringify([body, uploadTargets().map((a) => a.savedAt ?? a.confirmedAt)]);
    const key = submitted?.content === content ? submitted.key : newKey();
    mine = submitted = { key, content, at: new Date(), keys, notes: overall.input.notes };
    waitsFor = WAITS_FOR_SUBMIT;
    draw();
    await follow(view!.links.submit, { ...body, key });
    if (submitted === mine) {
      confirmTaken(mine);
      tellSent();
      // The view that shows the answers as sent mostly comes at once, and then the page changes only once.
      clearTimeout(slow);
      slow = setTimeout(holdStill, SLOW_MS, draw);
    }
    await load({ resend: false });
  } catch (err) {
    const status =
      err instanceof Error && 'status' in err && typeof err.status === 'number'
        ? err.status
        : undefined;
    const failedAt = mine && lostConnection(err) ? tick() : 0;
    if (mine && !failedAt && !anyConflict()) await load({ resend: false });
    // A view has shown in the meantime that the server took it.
    if (mine && mine !== submitted) return;
    sending = false;
    refused = {
      why:
        failedAt && status === 0
          ? `your ${sentWhat()} did not reach the server. Submit again.`
          : err instanceof Error
            ? err.message
            : String(err),
      status,
      failedAt,
      isByServer: mine !== null && !failedAt,
    };
    if (failedAt) lostAt = failedAt;
    else if (isSettled()) refused = null;
    draw();
    // This can take long, so the bar says before it what is known.
    if (failedAt) await load({ resend: false });
    const { activeElement } = document;
    if (activeElement === button || activeElement === document.body) goToChoice(findConflict());
  } finally {
    clearTimeout(slow);
  }
}

export function markOutdated() {
  isOutdated = true;
}
export function clearRefusal() {
  refused = null;
}
export function checkSubmission(asked: number) {
  const keys: readonly (string | undefined)[] | undefined = view!.submitKeys;
  if (submitted && keys?.includes(submitted.key)) {
    // A view asked for before the last save leaves the answer open, although it shows that the Submit took it. In any
    // other view a draft is a newer one, maybe of another page.
    confirmTaken(submitted, true);
    tellSent();
  } else if (refused && refused!.failedAt < asked && isSettled()) refused = null;
}
