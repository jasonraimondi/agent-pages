import { lostConnection } from '../../answer.mjs';
import { holdStill, rememberPlace, scrollBehavior } from '../shared/place.ts';
import { askLater, request } from '../shared/requests.ts';
import { cards, questionCard, updateCards, type Card } from './cards.ts';
import { draw } from './draw.tsx';
import { isOpen, isOver, isUnread, state, submitKey } from './state.ts';
import { sessionOf, sessionsOf } from './responses.ts';
import type { RoundData, SessionData, SessionRowData } from './types.ts';

// Cards of a session the user left with input that had not saved. They go on trying.
const left = new Map<string | null, [string, Card][]>();

export const newBelow = document.querySelector<HTMLButtonElement>('#new-below')!;
export let newQuestion: HTMLElement | null = null;

export function updateNewBelow() {
  const waiting =
    newQuestion?.isConnected &&
    !newQuestion.closest('.closed') &&
    (newQuestion.querySelector('summary')?.getBoundingClientRect().bottom ?? 0) >
      innerHeight -
        (newQuestion.closest('.round')?.querySelector<HTMLElement>('.actions')?.offsetHeight ?? 0);
  if (!waiting) newQuestion = null;
  newBelow.hidden = !waiting;
}

const SCROLLED_PX = 24;

/**
 * Folds the round the user has just ended to its line, and takes him there, so a screen reader reads what became of it.
 * On a slow server he can have moved on, to another part of the page or to input that stays in view.
 */
function foldEnded(round: RoundData) {
  const section = document.querySelector(`section[data-round="${round.n}"]`);
  const focused = document.activeElement;
  const scrolled = Math.abs(scrollY - state.endedAt) > SCROLLED_PX;
  for (const q of round.questions) {
    const card = questionCard(round, q);
    if (!card.draft.unsaved()) card.open = false;
  }
  holdStill(draw);
  const line = section?.querySelector<HTMLButtonElement>('.fold');
  const isElsewhere =
    focused?.isConnected &&
    focused !== document.body &&
    !(section?.contains(focused) && focused.closest('[hidden]'));
  if (isElsewhere) return;
  if (!scrolled) line?.scrollIntoView({ block: 'nearest' });
  line?.focus({ preventScroll: true });
}

function show(data: SessionData, initial: boolean, asked: number) {
  const hadBanner = document.querySelector('.done-banner') !== null;
  const firstNew = updateCards(data, asked);
  const wasOpen = state.shown?.rounds.find(isOpen);
  const closed = data.rounds.find((r) => r.n === wasOpen?.n && !isOpen(r));
  const ended = closed && submitKey(closed) === state.endedHere;
  // A round that closes elsewhere while the user looks at it stays as it is, so the page does not move under him.
  if (closed && !ended) state.unfolded.add(closed.n);
  state.shown = data;
  if (isOver(state.refused?.key)) state.refused = null;
  // The Submit or Abort without an answer did not arrive.
  if (state.lost && state.lost.at < asked) state.lost = state.endedHere = null;
  if (ended) foldEnded(closed);
  else holdStill(draw);
  if (data.done) {
    updateNewBelow();
    if (!hadBanner)
      document
        .querySelector('.done-banner')
        ?.scrollIntoView({ behavior: initial ? 'instant' : scrollBehavior() });
    return;
  }
  if (initial) {
    const target = data.rounds.find(isOpen) ?? data.rounds.find(isUnread);
    if (target)
      document
        .querySelector(`section[data-round="${target.n}"]`)
        ?.scrollIntoView({ behavior: 'instant' });
  } else {
    if (firstNew) newQuestion = document.getElementById(firstNew);
    updateNewBelow();
  }
}

/** Takes the session off the page. */
function clear(line: string | null) {
  cards.clear();
  state.unfolded.clear();
  state.shown = null;
  state.empty = line;
}

const RETRY_MS = 3_000;
const NO_CONNECTION = 'No connection. Trying again…';
const askSessionLater = askLater(loadSession);
export const allCards = () => [
  ...cards.values(),
  ...[...left.values()].flat().map(([, card]) => card),
];
export const anyUnsaved = () => allCards().some((c) => c.draft.unsaved());
const unsavedCards = (entries: Iterable<[string, Card]>) =>
  [...entries].filter(
    ([, card]) => card.draft.unsaved() || card.uploads.size > 0 || card.failed.length > 0,
  );
let loads = 0;
let newestShown = 0;

export async function loadSession() {
  const id = location.hash.slice(1) || null;
  const initial = id !== state.current;
  if (initial) {
    await Promise.all([...cards.values()].map((card) => card.draft.save()));
    if (id !== state.current) {
      left.set(state.current, unsavedCards(cards));
      state.current = id;
      clear(null);
      for (const [key, card] of unsavedCards(left.get(id) ?? [])) cards.set(key, card);
      left.delete(id);
    }
  }
  if (!id) clear(listLost ? NO_CONNECTION : 'No session yet.');
  draw();
  if (initial) updateNewBelow();
  if (!id) return;
  const entry = state.sessions.find((s) => s.id === id);
  if (!entry) {
    if (listLost) {
      if (!state.shown) state.empty = NO_CONNECTION;
      askSessionLater(RETRY_MS);
    } else {
      clear('This session is gone.');
    }
    draw();
    return;
  }
  const load = ++loads;
  const asked = ++state.clock;
  let data: SessionData;
  try {
    data = sessionOf(await request(entry.links.self.href));
  } catch (err) {
    if (id !== state.current || load !== loads) return;
    // Without a connection the session may still be there, and the page may hold input that is not saved.
    if (lostConnection(err) || listLost) {
      if (!state.shown) state.empty = NO_CONNECTION;
      askSessionLater(RETRY_MS);
    } else {
      clear('This session is gone.');
    }
    draw();
    return;
  }
  // An older answer that arrives late lacks the newest questions, and would take their cards off the page.
  if (id !== state.current || load < newestShown) return;
  newestShown = load;
  // This answer can be older than a load that failed, whose next try must stay.
  if (load === loads) askSessionLater();
  const isFirst = state.shown === null;
  show(data, isFirst, asked);
  if (isFirst) returnToPlace?.();
}

let lists = 0;
let newestList = 0;
// Whether the list on the page may lack a session, because the last request for it got no answer.
let listLost = false;
const refreshLater = askLater(refresh);

export async function loadSessions() {
  const list = ++lists;
  let loaded: SessionRowData[];
  try {
    loaded = sessionsOf(await request('api/sessions'));
  } catch (err) {
    if (!lostConnection(err)) throw err;
    // The list on the page is still of use, also to load the session on it.
    listLost = true;
    return refreshLater(RETRY_MS);
  }
  // An older answer that arrives late can lack an answer the user has just submitted.
  if (list < newestList) return;
  newestList = list;
  state.sessions = loaded;
  listLost = false;
  refreshLater();
  askSessionsLater(
    state.sessions
      .map((s) => s.unread?.askAgainIn)
      .filter((delay): delay is number => delay !== undefined && delay !== 0)
      .sort((a, b) => a - b)[0],
  );
}

const askSessionsLater = askLater(async () => {
  await loadSessions();
  draw();
});

export async function refresh() {
  await loadSessions();
  if (!location.hash && state.sessions.length) {
    location.hash = (
      state.sessions.find((s) => s.open && s.group === 'active') ?? state.sessions[0]
    ).id;
    return; // hashchange loads it
  }
  await loadSession();
}

let returnToPlace: (() => void) | undefined;
export function rememberGrillPlace() {
  returnToPlace = rememberPlace();
}
