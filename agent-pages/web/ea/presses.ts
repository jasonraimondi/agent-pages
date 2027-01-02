import { lostConnection, unanswered } from '../../answer.mjs';
import { ANSWER_MS, follow } from '../shared/requests.ts';
import type { Link } from '../../server.ts';
import { $, tick, draw } from './desk.ts';
import { answers } from './answers.ts';
import { keepPlace } from './navigation.ts';
import { view, viewAt, viewAsked } from './brief.ts';
import { load } from './loading.ts';
import type { Card, Answer } from './types.ts';

// The last press of "Work in parallel", of each star and of each Later, until a view shows what it asked for or the user had time to read that it failed.
const presses = new Map<
  string,
  {
    on: boolean;
    isOn: () => boolean | undefined;
    isSaving: boolean;
    hasFailed: boolean;
    failedAt: number;
    toldAt?: number;
  }
>();
const READ_MS = 5_000;
// The last press on a star, so that a double tap does not take it back.
let starTap = { at: -Infinity, id: '' };
/** When the cards of the list last changed their order. */
let movedAt = -Infinity;
export const DOUBLE_TAP_MS = 500;
/** The items that he put off since he opened this card. A line with Undo stands at the place of each. */
export const putOffHere = new Set<string>();

/** Puts an item off or takes it back, and goes with the focus to where he can undo that or go on with the item. */
export async function putOff(answer: Answer, on: boolean) {
  const { key } = answer;
  const pressedAt = tick();
  const pressedTop = scrollY;
  const pressedFrom = document.activeElement;
  const save = (isOn: boolean) =>
    press(`later/${key}`, isOn, {
      link: view!.links.later,
      // The server puts off no item that has an answer there, such as one that he has just cleared.
      before: () => answer.draft.save(),
      body: { key, brief: view!.n },
      isOn: () => answer.later,
      take: () => {
        answer.later = isOn;
      },
    });
  if (on) putOffHere.add(key);
  await save(on);
  if (answers.get(key) !== answer) return;
  if (on && !unanswered(answer)) {
    // What he answered since the press is his newer word.
    if (answer.later) await save(false);
    if (answer.changedAt! > pressedAt) {
      // A failure would stand where the page says that his answer is saved.
      presses.delete(`later/${key}`);
      draw();
    }
    return;
  }
  if (answer.later !== on) return;
  const activeElement = document.activeElement!;
  // On an iPhone a tap on a button leaves the focus where it was, and he can go on typing in a field.
  const isWherePressed = activeElement === pressedFrom && !activeElement.matches('textarea');
  const isHere =
    activeElement === document.body ||
    isWherePressed ||
    [`${key}/later`, `${key}/undo`].includes(activeElement.id);
  // The first view after he leaves it moves it.
  if (!isHere && activeElement.closest<HTMLElement>('[data-answer]')?.dataset.answer === key)
    return;
  const hasScrolled = scrollY !== pressedTop;
  if (answer.isAside !== on) {
    answer.isAside = on;
    keepPlace(draw);
  }
  restTaps();
  if (isHere)
    document
      .getElementById(on ? `${key}/undo` : `${key}/summary`)
      ?.focus({ preventScroll: hasScrolled });
}

let restTimer: ReturnType<typeof setTimeout>;
/** Keeps the second tap of a double tap from what has just moved under the finger. */
function restTaps() {
  $('#workstreams')!.classList.add('resting');
  clearTimeout(restTimer);
  restTimer = setTimeout(() => $('#workstreams')!.classList.remove('resting'), DOUBLE_TAP_MS);
}

export function toggleStar(
  ws: Card,
  isSaving: boolean,
  isOn: boolean,
  { detail }: Pick<MouseEvent, 'detail'>,
) {
  const at = performance.now();
  const isDouble = starTap.id === ws.id && at - starTap.at < DOUBLE_TAP_MS;
  // A key goes with the focus to the right card, so only a finger or a mouse can hit one that just moved there.
  if (isSaving || (detail > 0 && (isDouble || at - movedAt < DOUBLE_TAP_MS))) return;
  starTap = { at, id: ws.id };
  void press(`star/${ws.id}`, !isOn, {
    link: view!.links.star,
    body: { workstream: ws.id },
    isOn: () => isStarred(ws),
    take: () => {
      view!.starred = [...view!.starred.filter((id) => id !== ws.id), ...(isOn ? [] : [ws.id])];
    },
  });
}

export const isStarred = (ws: Card) => view!.starred.includes(ws.id);

/** Saves what a press asks for. `take` puts it in the view that the page has, in case the next one does not come. */
async function press(
  name: string,
  on: boolean,
  {
    link,
    body,
    isOn,
    take,
    before,
  }: {
    link: Link;
    body?: object;
    isOn: () => boolean | undefined;
    take: () => void;
    before?: () => Promise<unknown>;
  },
) {
  const mine = { on, isOn, isSaving: true, hasFailed: false, failedAt: 0 };
  presses.set(name, mine);
  draw();
  try {
    await before?.();
    await follow(link, { ...body, on }, AbortSignal.timeout(ANSWER_MS));
    take();
  } catch (err) {
    mine.hasFailed = true;
    if (lostConnection(err)) mine.failedAt = tick();
  }
  await load({ resend: false });
  mine.isSaving = false;
  settlePresses();
  draw();
}

export function settlePresses() {
  for (const [name, mine] of presses) {
    if (mine.isSaving) continue;
    if (mine.on === mine.isOn() || viewAt - mine.toldAt! > READ_MS) presses.delete(name);
    else if (viewAsked > mine.failedAt) mine.toldAt ??= viewAt;
  }
}

/** What to show of a switch, a star or a Later that is `isOn` in the view. */
export function pressOf(name: string, isOn: boolean | undefined) {
  const last = presses.get(name);
  if (last?.isSaving) return { isOn: last.on, isSaving: true, problem: '' };
  // Short enough for two lines beside the switch on a small phone, so that a failure moves nothing.
  const problem = !last?.hasFailed
    ? ''
    : viewAsked < last.failedAt
      ? 'Perhaps not saved.'
      : 'Not saved. Try again.';
  return { isOn, isSaving: false, problem };
}

export const setParallel = (on: boolean) =>
  press('parallel', on, {
    link: view!.links.parallel,
    isOn: () => view!.parallel,
    take: () => {
      view!.parallel = on;
    },
  });

export function cardsMoved() {
  movedAt = performance.now();
}
export function isSavingLater(key: string) {
  return presses.get('later/' + key)?.isSaving;
}

export async function unlinkThread(ws: Card, id: string) {
  const threadsOf = () => view!.workstreams.find((other) => other.id === ws.id)?.threads ?? [];
  await press(`unlink/${ws.id}/${id}`, true, {
    link: view!.links.unlink,
    body: { workstream: ws.id, thread: id },
    isOn: () => !threadsOf().some((thread) => thread.id === id),
    take: () => {},
  });
  if (document.activeElement === document.body)
    document.getElementById(`${ws.id}/heading`)?.focus({ preventScroll: true });
}

export function leaveWorkstream() {
  putOffHere.clear();
}
