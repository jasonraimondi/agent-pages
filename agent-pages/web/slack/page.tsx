import type { ToggleEvent } from 'react';
import { render } from '../shared/render.tsx';
import { refreshAttention } from '../shell/blocked.ts';
import { refreshPages } from '../shell/navigation.ts';
import { connectEvents, type Status } from '../shared/events.ts';
import { ANSWER_MS, askLater, follow, request } from '../shared/requests.ts';
import type { Seen } from '../../slack/server.ts';
import { clockTime, duration } from '../ea/conversation-types.ts';
import { GroupsView, InboxView, type Message } from './Inbox.view.tsx';
import { starts } from './start.tsx';
import { inboxFrom, type InboxView as View } from './view-data.ts';

const TICK_MS = 30_000;
/** From this age on, the page says of a list when it was true. */
const OLD_MS = 30 * 60_000;
/** A wait up to this long needs no word. */
const SHORT_WAIT_MS = 10_000;

const READERS = { connector: 'through Claude’s connector', app: 'with your Slack app' };

let view: View | null = null;
let gotAt = 0;
let loadError = '';
let isPressed = false;
let pressError = '';
let isFoldOpen = false;
let connectionStatus: Status = 'connecting';
let updateAvailable = false;
// An answer that comes after a newer one says nothing new.
let asked = 0;
let shown = 0;

async function take(ask: Promise<unknown>) {
  const number = ++asked;
  const next = inboxFrom(await ask);
  if (number < shown) return;
  shown = number;
  view = next;
  gotAt = Date.now();
  loadError = pressError = '';
  draw();
  if (view.on) work.resume();
  loadLater(view.on ? view.askAgainIn : undefined);
}

const loadLater = askLater(async () => {
  try {
    await take(request('api/view'));
  } catch (err) {
    loadError = err instanceof Error ? err.message : String(err);
    draw();
    throw err;
  }
});

const work = starts({ getView: () => view, draw: () => draw(), load: () => loadLater(0) });

async function check() {
  const link = view?.on ? view.links.check : undefined;
  if (isPressed || !link) return;
  isPressed = true;
  pressError = '';
  draw();
  try {
    await take(follow(link, {}, AbortSignal.timeout(ANSWER_MS)));
  } catch (err) {
    pressError = `Slack was not checked: ${err instanceof Error ? err.message : String(err)}.`;
  }
  isPressed = false;
  draw();
}

/** The time on the clock of the server. */
const now = (current: { now: number }) => current.now + Date.now() - gotAt;

const count = (n: number) => `${n} ${n === 1 ? 'thread was' : 'threads were'}`;

/** What the list shows, in the words for its age. */
function groups() {
  if (!view?.on || !view.seen) return null;
  const { seen, problem } = view;
  const waiting = seen.threads.filter(({ state }) => state === 'waits');
  const unread = seen.threads.filter(({ state }) => state === 'unread');
  const calm = seen.threads.filter(({ state }) => state === 'calm');
  const isOld = problem !== null || now(view) - seen.at >= OLD_MS;
  const more = [
    ...(seen.hasMore ? ['Slack had more than one look takes'] : []),
    ...(seen.hasWarning ? ['Slack warned that a search was not complete'] : []),
    ...(unread.length ? [`${count(unread.length)} not read`] : []),
  ];
  return {
    waiting,
    unread,
    calm,
    isOld,
    more,
    isWhole: !more.length && seen.isProven,
    time: clockTime(seen.at),
  };
}

/** The end of a look for a screen reader. It has no age, which would be read out each time that it changes. */
function outcome(
  { waiting, more, isWhole, time }: NonNullable<ReturnType<typeof groups>>,
  { pausedUntil, keyProblem, unjudged }: Seen,
) {
  const result = waiting.length
    ? `${count(waiting.length)} waiting on you.`
    : isWhole
      ? 'Nothing waited on you.'
      : 'No thread was found that waited on you.';
  const doubt = more.length
    ? ` There can be more: ${more.join(', and ')}.`
    : isWhole
      ? ''
      : ' Somebody can wait who is not here.';
  const why = [
    ...(pausedUntil ? [' Slack asked for a pause.'] : []),
    ...(keyProblem ? [' Your Slack app stopped working.'] : []),
    ...(unjudged ? [' Claude judged no thread.'] : []),
  ];
  return `Looked at ${time}. ${result}${doubt}${why.join('')}`;
}

function message(threads: ReturnType<typeof groups>): Message {
  if (!view) return { kind: 'loading', loadError };
  if (!view.on) return { kind: 'off', settings: view.links.settings.href };
  const { seen, problem } = view;
  const isBusy = isPressed || view.isLooking;
  const at = now(view);
  const age = seen ? at - seen.at : 0;
  const status = isBusy
    ? `Looking in Slack… ${seen ? `This is from ${clockTime(seen.at)}.` : view.reader === 'app' ? 'This takes a few seconds, and up to two minutes when Slack asks for a pause.' : 'This takes about 20 seconds.'}`
    : !seen
      ? problem
        ? 'No list yet.'
        : 'Not looked yet.'
      : null;
  const lookedAt =
    !seen || status
      ? null
      : problem !== null || age >= OLD_MS
        ? `Last looked at ${clockTime(seen.at)}, ${duration(age)} ago, ${READERS[seen.by]}.`
        : `Looked ${duration(age)} ago, at the last 7 days, ${READERS[seen.by]}.`;
  const wait = isBusy ? 0 : (view.askAgainIn ?? 0);
  const next =
    wait > SHORT_WAIT_MS ? `The next check can begin at ${clockTime(view.now + wait)}.` : null;
  const list =
    seen && threads
      ? {
          ...threads,
          none: noneOf(threads, isBusy),
          isProven: seen.isProven,
          pausedUntil: seen.pausedUntil ? clockTime(seen.pausedUntil) : undefined,
          keyProblem: seen.keyProblem,
          unjudged: seen.unjudged,
          unreadable: view.unreadable,
          isFoldOpen: isFoldOpen || threads.calm.some(({ id }) => work.has(id)),
        }
      : null;
  return {
    kind: 'on',
    seen: list,
    now: at,
    status,
    line: [lookedAt, next].filter(Boolean).join(' '),
    problem,
    pressError,
    outcome: threads && seen ? outcome(threads, seen) : '',
    isBusy,
    canCheck: Boolean(view.links.check),
  };
}

/** What stands in the place of the threads that wait, while there are none. */
function noneOf(
  { more, isWhole, isOld, time }: NonNullable<ReturnType<typeof groups>>,
  isBusy: boolean,
) {
  return more.length
    ? 'No thread that was read waits on you, but the look did not cover all.'
    : !isWhole
      ? 'No thread was found that waits on you, but it is not sure that the look was for you.'
      : isOld || isBusy
        ? `At ${time}, nothing waited on you.`
        : 'Nothing waits on you.';
}

function toggle(e: ToggleEvent<HTMLDetailsElement>) {
  // Native toggle does not bubble from a nested fold.
  if (e.target === e.currentTarget) isFoldOpen = e.currentTarget.open;
}

const main = document.getElementById('main');
const nav = document.getElementById('groups');

function draw() {
  const active = document.activeElement;
  const id = active?.id;
  const start = active instanceof HTMLTextAreaElement ? active.selectionStart : null;
  const end = active instanceof HTMLTextAreaElement ? active.selectionEnd : null;
  const threads = groups();
  render(
    <InboxView
      connection={connectionStatus}
      updateAvailable={updateAvailable}
      message={message(threads)}
      onCheck={check}
      onToggle={toggle}
      Work={work.ThreadWork}
      Left={work.Left}
    />,
    main,
  );
  render(<GroupsView threads={threads} />, nav);
  // A look can move a thread with the form that he types in.
  const field = id && document.activeElement === document.body ? document.getElementById(id) : null;
  field?.focus({ preventScroll: true });
  if (field instanceof HTMLTextAreaElement && start !== null && end !== null) {
    field.setSelectionRange(start, end);
  }
}

nav?.addEventListener('click', (e) => {
  if (!(e.target instanceof Element) || !e.target.closest('[href="#calm"]')) return;
  isFoldOpen = true;
  draw();
});
setInterval(() => {
  if (!document.hidden && view?.on) draw();
}, TICK_MS);

draw();
const refresh = () => {
  loadLater(0);
  void refreshPages();
  void refreshAttention();
};
connectEvents({
  channel: 'slack',
  onOpen: refresh,
  onLinks: refresh,
  onMessage: () => loadLater(0),
  onWake: refresh,
  onStatus: (next) => {
    connectionStatus = next;
    draw();
  },
  isDirty: work.isBusy,
  onUpdate: (available) => {
    updateAvailable = available;
    draw();
  },
});
