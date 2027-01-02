import { conflicts, nextWaiting, shownWorkstream } from '../../answer.mjs';
import { isOnTop } from './conversation-types.ts';
import { holdStill, scrollBehavior } from '../shared/place.ts';
import { tellUse } from '../shared/uses.ts';
import { $, draw, returnToPlace } from './desk.ts';
import { unfold } from './folds.ts';
import { talk } from './messages.ts';
import { answersOf } from './answers.ts';
import { releaseHeld } from './conflicts.ts';
import { view } from './brief.ts';

export let current: string | null = null;

function goToCard(id: string) {
  if (id === current) return;
  current = id;
  history.pushState(null, '', `#${encodeURIComponent(current)}`);
  seenHash = location.hash;
  draw();
}

export function goToMessage(id: string) {
  if (!isOnTop(id)) goToCard(id);
  talk.goTo(id);
}

/** Shows the last line of a conversation, such as a question that he just asked at the top of the page. */
export function goToConversation(id: string) {
  goToCard(id);
  $('#workstreams .lines')?.lastElementChild?.scrollIntoView({
    block: 'center',
    behavior: 'instant',
  });
  document.getElementById(`${id}/conversation`)?.focus({ preventScroll: true });
}

const composerBox = () => document.activeElement?.closest('.composer')?.getBoundingClientRect();
/** Returns a function that puts the message he is typing back at its place on the screen. */
export function holdComposer() {
  const before = composerBox();
  return () => {
    const now = composerBox();
    if (before && now && before.bottom > 0 && before.top < innerHeight)
      scrollBy({ top: now.top - before.top, behavior: 'instant' });
  };
}
/** Returns a function that scrolls the list of cards back, because Chrome goes along with a focused card that moves. */
export function holdList() {
  const places: [HTMLElement, number][] = ['#drawer', '.sidebar'].map((box) => [
    $(box)!,
    $(box)!.scrollTop,
  ]);
  return () => {
    for (const [box, top] of places) box.scrollTop = top;
  };
}
export function keepPlace(change: () => void) {
  const release = holdComposer();
  holdStill(change);
  release();
}

/** Scrolls the button that sends a message above the keyboard and the Submit bar. */
export function revealSend() {
  const box = document.activeElement?.matches('textarea') && composerBox();
  if (!box) return;
  const { top, bottom } = box;
  const { offsetTop, height } = visualViewport!;
  const bar = $('#send')!;
  const end = Math.min(
    offsetTop + height,
    getComputedStyle(bar).position === 'sticky' && !bar.hidden
      ? bar.getBoundingClientRect().top
      : Infinity,
  );
  const start = Math.max(
    offsetTop,
    ...['#drawer-toggle', '#attention', '.app-banners'].map(
      (id) => $(id)!.getBoundingClientRect().bottom,
    ),
  );
  if (bottom <= end || bottom - top >= end - start) return;
  scrollBy({ top: bottom - end + 8, behavior: 'instant' });
  // At the end of the page only the browser can move what the keyboard leaves visible.
  if (composerBox()!.bottom > end)
    document
      .activeElement!.closest('.composer')!
      .scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

let seenHash: string | null = null;
// The question that a notification led to, until the page shows it.
let namedQuestion: string | null = null;

/** Picks the workstream to show, and makes the address name it. */
export function select() {
  const goesOn = (id: string | null) => view!.folded?.[id!] ?? id;
  const named = goesOn(decodeURIComponent(location.hash.slice(1)));
  const isQuestion = view!.questions?.some(({ id }) => id === named) ?? false;
  if (isQuestion && location.hash !== seenHash) namedQuestion = named;
  // A push can come after the user went to another workstream and before `hashchange` says so.
  else if (location.hash !== seenHash) current = null;
  current = goesOn(current);
  current =
    shownWorkstream(
      view!.workstreams.map((ws) => ws.id),
      current,
      named,
    ) ?? null;
  if (current && decodeURIComponent(location.hash.slice(1)) !== current)
    history.replaceState(history.state, '', `#${encodeURIComponent(current)}`);
  seenHash = location.hash;
}

// Set while the address changes to a workstream because the user asked for its first open item.
let goingToItem = false;

const currentIndex = () => view!.workstreams.findIndex((ws) => ws.id === current);

export function goToWaiting() {
  goToItem(nextWaiting(view!.workstreams.map(answersOf), currentIndex()));
}

// The item that the page last went to, and where that left the page. The end of the page can keep an item from the top.
let lastShown: { key: string; scrollY: number } | null = null;

/** Goes down the page from where the user is, then on to the next workstreams, then round from the top. */
export function goToNext() {
  const all = view!.workstreams.map(answersOf);
  const at = currentIndex();
  const own = all[at];
  const edge = topEdge($('.workstream')!) + ITEM_GAP_PX + 1;
  const passed = own.findLastIndex(
    ({ key }) =>
      (document.getElementById(`${key}/summary`)?.getBoundingClientRect().top ?? NaN) <= edge,
  );
  const shown =
    lastShown && scrollY >= lastShown.scrollY - 1
      ? own.findIndex(({ key }) => key === lastShown!.key)
      : -1;
  goToItem(
    nextWaiting(
      [own.slice(Math.max(passed, shown) + 1), ...all.slice(at + 1), ...all.slice(0, at), own],
      0,
    ),
  );
  tellUse('brief.next');
}

function goToItem({ key }: { key: string }) {
  const [id] = key.split('/');
  if (id === current) return showItem(key);
  goingToItem = true;
  location.hash = encodeURIComponent(id);
}

const ITEM_GAP_PX = 16;

/** Where the bars at the top end. */
function topEdge(workstream: Element) {
  // A long name makes the sticky header higher than any margin in the styles; on mobile the header is sr-only so measure #drawer-toggle.
  const header = $('header', workstream)!.getBoundingClientRect();
  return header.height > 2
    ? header.bottom
    : Math.max(
        ...['#drawer-toggle', '#attention'].map((bar) => $(bar)!.getBoundingClientRect().bottom),
      );
}

export function showItem(key: string) {
  const summary = document.getElementById(`${key}/summary`)!;
  const item = summary.parentElement!;
  unfold(item);
  item.scrollIntoView({ behavior: 'instant' });
  scrollBy(
    0,
    Math.min(
      0,
      item.getBoundingClientRect().top - topEdge(item.closest('.workstream')!) - ITEM_GAP_PX,
    ),
  );
  lastShown = { key, scrollY };
  summary.focus({ preventScroll: true, focusVisible: true });
}

/** The item that a link of the list "Later" names, unless he has taken it back since or went to another card. */
export function putOffInAddress() {
  const key = new URLSearchParams(location.search).get('later');
  return view!.later.includes(key!) && key!.startsWith(`${current}/`) ? key : null;
}

/** Shows the question that the address named, and says whether there was one. */
export function showQuestion() {
  const question = namedQuestion && document.getElementById(`${namedQuestion}/question`);
  namedQuestion = null;
  if (!question) return false;
  unfold(question);
  question.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  question.focus({ preventScroll: true });
  return true;
}

export function findConflict() {
  const onPage = $('.workstream:not([hidden]) .conflict, #overall .conflict');
  if (onPage) return onPage;
  const ws = view?.workstreams.find((w) => answersOf(w).some((a) => conflicts(a).length > 0));
  if (!ws) return null;
  current = ws.id;
  history.replaceState(history.state, '', `#${encodeURIComponent(current)}`);
  draw();
  return $('.workstream:not([hidden]) .conflict');
}

export function goToChoice(choice: HTMLElement | null) {
  if (!choice) return;
  unfold(choice);
  choice.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  choice.focus({ preventScroll: true, focusVisible: true });
}

export function listenForCard() {
  addEventListener('hashchange', () => {
    if (!view) return;
    const activeId = document.hasFocus() ? document.activeElement?.id : null;
    releaseHeld(activeId);
    select();
    draw();
    const waits =
      goingToItem &&
      nextWaiting([answersOf(view!.workstreams.find((ws) => ws.id === current)!)], 0);
    goingToItem = false;
    const isBack = returnToPlace();
    if (showQuestion()) return;
    if (waits) return showItem(waits.key);
    const heading = document.getElementById(`${current}/heading`);
    if (!isBack) heading?.closest('.workstream')?.scrollIntoView({ behavior: scrollBehavior() });
    heading?.focus({ preventScroll: true });
  });
}
