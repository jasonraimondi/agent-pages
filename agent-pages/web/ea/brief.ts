import { asksSame, conflicts, followInput, isSameItem, locked, unsaved } from '../../answer.mjs';
import { holdCard, holdStill } from '../shared/place.ts';
import type { Conversation } from '../../ea/conversation.ts';
import { $, draw, returnToPlace } from './desk.ts';
import { unfold, refreshPast } from './folds.ts';
import { talk } from './messages.ts';
import { answers, overall, entriesOf, updateAnswer, overallDraft } from './answers.ts';
import { dropped, drop } from './kept.ts';
import { isStarred, settlePresses, cardsMoved } from './presses.ts';
import {
  current,
  holdComposer,
  holdList,
  select,
  showItem,
  showQuestion,
  putOffInAddress,
} from './navigation.ts';
import { notify, tellReplies } from './news.ts';
import { load } from './loading.ts';
import { markOutdated, checkSubmission } from './submit.ts';
import type { Card, ExtraCard, BriefView } from './types.ts';

const OFF_BRIEF = {
  talk: 'You asked for this. Your EA has not put it on the brief yet.',
  request: 'You asked for this. Your EA has not put it on the brief yet.',
  off: 'This workstream is no longer on the brief.',
  left: 'This workstream is no longer on the brief.',
};
const isPickedUp = ({ earlier, lines }: Conversation) =>
  earlier > 0 || lines.some((line) => line.from === 'ea' || line.state === 'acted');
/** A card for a conversation that the brief has no workstream for. */
const offBriefCard = (card: ExtraCard): Card => ({
  headline: OFF_BRIEF[card.status],
  nextStep: null,
  tasks: [],
  actions: [],
  concerns: [],
  questions: [],
  sessions: [],
  sources: [],
  progress: { done: [], inFlight: [], waitingOnOthers: [] },
  ...card,
  ...(card.status === 'request' && isPickedUp(card.conversation) && { status: 'talk' }),
});

export let view: BriefView | null = null;

// When the view came, on the clock of the page.
export let viewAt = 0;
// When it was asked for, as `clock` counts.
export let viewAsked = 0;

export let loaded = false;

export const isDone = (ws: Card) => ws.status === 'done' || ws.status === 'left';

export function show(next: BriefView, asked: number) {
  const release = holdComposer();
  const focused = document.activeElement!;
  const activeId = document.hasFocus() ? focused?.id : null;
  // The caret is still in the field when the user comes back from another window.
  const inKey = focused?.closest<HTMLElement>('[data-answer]')?.dataset.answer;
  const caret: [number, number] | null =
    focused instanceof HTMLTextAreaElement ? [focused.selectionStart, focused.selectionEnd] : null;
  const before = view;
  const newBrief = before !== null && next.n !== before.n;
  talk.follow(next);
  const cards = [...next.workstreams, ...(next.offBrief ?? []).map(offBriefCard)];
  cards.push(
    ...talk
      .orphans(new Set(cards.map((ws) => ws.id)))
      .map((ws) => offBriefCard({ ...ws, status: 'off' })),
  );
  viewAt = performance.now();
  viewAsked = asked;
  // An older server knows no stars and no Later.
  view = { ...next, starred: next.starred ?? [], later: next.later ?? [] };
  const open = cards.filter((ws) => !isDone(ws));
  // In the order of the list, so the page opens on what is not done and "waiting on you" steps down the list.
  view.workstreams = [
    ...open.filter(isStarred),
    ...open.filter((ws) => !isStarred(ws)),
    ...cards.filter(isDone),
  ];
  const order = ({ workstreams }: BriefView) => workstreams.map((ws) => ws.id).join(' ');
  const hasMoved = before !== null && order(before) !== order(view);
  if (hasMoved) cardsMoved();
  settlePresses();
  for (const [
    name,
    {
      dropped: { keptAt },
    },
  ] of dropped)
    if (keptAt! < asked) dropped.delete(name);
  const keys = new Set<string>();
  const gone = new Set<string>();
  function letGo(key: string) {
    const answer = answers.get(key)!;
    answers.delete(key);
    gone.add(key);
    drop(answer, before!);
  }
  const fresh = [];
  let freshCount = 0;
  let isFolding = false;
  for (const ws of view.workstreams) {
    let wsFresh = 0;
    for (const { key, kind, item } of entriesOf(ws)) {
      keys.add(key);
      const old = answers.get(key);
      // A brief that this page has not seen can have dropped the item, and this is then another question.
      const mayBeOther = old && next.n > before!.n + 1 && unsaved(old) && !asksSame(old.item, item);
      if (old && (!isSameItem(old, { kind, item }) || mayBeOther)) letGo(key);
      const existing = answers.get(key);
      const canHold = !existing || !locked(existing);
      const busy = !canHold
        ? []
        : activeId === `${key}/notes`
          ? ['notes']
          : activeId?.startsWith(`${key}/message`)
            ? ['edit']
            : [];
      const wasOpened = answers.get(key)?.opened;
      if (updateAnswer(key, kind, item, asked, newBrief, busy, key === inKey)) wsFresh += 1;
      if (wasOpened && !answers.get(key)!.opened) isFolding = true;
    }
    if (wsFresh > 0) {
      fresh.push(ws);
      freshCount += wsFresh;
    }
  }
  for (const key of Array.from(answers.keys())) if (!keys.has(key)) letGo(key);
  const beforeOverall = overall.input.notes;
  const hadConflict = conflicts(overall).length > 0;
  overall.unsure = followInput(
    overall,
    { notes: view.notes },
    asked,
    activeId === 'overall-notes' ? ['notes'] : [],
  );
  if (overall.input.notes !== beforeOverall) {
    overall.saved = '';
    // A Submit on another page takes the note.
    if (overall.input.notes.trim()) markOutdated();
  }
  if (conflicts(overall).length) overallDraft.pause();
  else if (hadConflict && overallDraft.pending()) void overallDraft.save();
  if (!overallDraft.unsaved() && conflicts(overall).length === 0) {
    overall.attachments = view.attachments ?? [];
  } else if (view.attachments?.length) {
    const known = new Set(overall.attachments.map((a) => a.marker));
    overall.attachments = [
      ...overall.attachments,
      ...view.attachments.filter((a) => !known.has(a.marker)),
    ];
  }
  checkSubmission(asked);
  loaded = true;
  select();
  // A list follows a focus that he can see, so only a finger or a mouse leaves it where it is.
  const releaseList = hasMoved && focused.matches('.star:not(:focus-visible)') ? holdList() : null;
  (isFolding ? holdCard : holdStill)(draw);
  refreshPast();
  if (
    [...answers.values()].some((a) => a.unsure && !a.draft.unsaved()) ||
    (overall.unsure && !overallDraft.unsaved())
  ) {
    void load({ resend: false });
  }

  // A replaced answer has new elements, so the field the user was in is found again by its id.
  if (focused.id && document.activeElement !== focused) {
    // The fold goes when nothing is done any more.
    const goesOn = Object.entries(view.folded ?? {}).find(
      ([id]) => talk.fieldId(id) === focused.id,
    );
    const isLostStar = focused.matches('.star') && !document.getElementById(focused.id);
    const same = document.getElementById(
      isLostStar
        ? focused.id.replace(/star$/, 'tab')
        : focused.id === 'done-name'
          ? `${current}/tab`
          : goesOn
            ? talk.fieldId(goesOn[1])
            : focused.id,
    );
    // A workstream that is done now can have taken its link into the closed fold.
    const lost = [...gone].find((key) => focused.id.startsWith(`${key}/`));
    const again = lost ? null : same?.closest('#done:not([open])') ? $('#done-name') : same;
    again?.focus({ preventScroll: true });
    if (caret && again instanceof HTMLTextAreaElement) again.setSelectionRange(...caret);
    const kept =
      lost &&
      [...document.querySelectorAll<HTMLElement>('.kept article')].find(
        (card) => card.dataset.key === lost,
      );
    if (kept) {
      // The card gets new elements once its text is saved, so the heading of all of them holds the focus.
      $('#kept-name')!.focus({ preventScroll: true });
      kept.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  } else if (
    caret &&
    focused instanceof HTMLTextAreaElement &&
    focused.selectionStart !== caret[0]
  ) {
    // Another page changed the text, which moves the caret to its end.
    focused.setSelectionRange(...caret);
  }
  releaseList?.();
  release();
  if (before === null) {
    const key = putOffInAddress();
    // Before the return, so that a reload finds the place where he was in the open part.
    if (key) unfold(document.getElementById(`${key}/summary`)!);
    const isBack = returnToPlace();
    if (!showQuestion() && !isBack && key) showItem(key);
  }
  if (before !== null && next.n > before.n) notify(before, fresh, freshCount);
  tellReplies(before !== null);
}
