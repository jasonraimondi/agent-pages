import type { Link } from '../../server.ts';
import { ANSWER_MS, askLater, follow, request } from '../shared/requests.ts';
import { clockTime, duration, type Place, type TicketWork } from './conversation-types.ts';
import { failure, isObject } from './conversation-storage.ts';
import {
  isList,
  readClosing,
  unreadable,
  type Press,
  type TicketList,
  type TicketRow,
} from './ticket-data.ts';
import type { conversations } from './conversation.ts';
import { DraftTicket, Tickets, TicketsButton, TicketStates } from './Tickets.tsx';

const names = new Intl.ListFormat('en', { type: 'conjunction' });
export const rowId = (number: string) => `ticket-row/${number}`;

type Options = {
  getLink: () => Link | undefined;
  getPlace: () => Place | undefined;
  workOf: (number: string) => TicketWork | undefined;
  getNamed: () => string[];
  talk: ReturnType<typeof conversations>;
  draw: () => void;
};
export type Closing = {
  step: 'choosing' | 'closing' | 'closed' | 'undoing' | 'refused';
  since: number;
  link?: Link;
  ask?: Link;
  state?: string;
  to?: string;
  undo?: Press;
  problem?: string;
  lost?: Press;
  isUnclear?: boolean;
};

function ticketState({ getLink, getPlace, workOf, getNamed, talk, draw }: Options) {
  let list: TicketList | null = null;
  let wasLocal = false;
  let rows: TicketRow[] = [];
  let drawn: TicketList | null = null;
  let gotAt = 0;
  let isPressed = false;
  let failed = '';
  let failedAt = 0;
  // An answer that comes after a newer one says nothing new.
  let asked = 0;
  let shown = 0;
  // The tickets that the brief named when the page last asked.
  let named = '';
  /**
   * What he does to close a ticket on this Mac, by its number: `choosing`, `closing`, `closed` with the way back in `undo`,
   * `undoing`, or `refused` because it changed elsewhere. Its row keeps its place meanwhile. `since` is the last request
   * for the list that can lack what he did. `lost` is a press whose reply did not come, and `isUnclear` says that nobody
   * knows yet what became of it. The page then only asks, and never presses by itself.
   */
  const closings = new Map<string, Closing>();
  let said = '';

  const isListedHere = (id: string) =>
    list?.tickets?.some((ticket) => ticket.isLocal && ticket.number === id);

  async function take(ask: Promise<unknown>) {
    const number = ++asked;
    named = getNamed().join();
    const next = await ask;
    if (number < shown || !getLink()) return;
    if (!isList(next)) throw unreadable();
    shown = number;
    list = next;
    wasLocal = Boolean(next.isLocal);
    if (number > failedAt) failed = '';
    // The clock of the page can stand still while the computer sleeps, and an old state would then count as new.
    gotAt = Date.now();
    if (!list.isReading && !list.isSoon) isPressed = false;
    for (const [id, { step, since }] of closings) {
      if (!(number > since)) continue;
      const isBack = step === 'closed' && isListedHere(id);
      if (isBack) said = `${id} is open again.`;
      if (step === 'undoing' || isBack) closings.delete(id);
    }
    drawRows();
    askTicketsLater(list.askAgainIn);
  }
  const askTicketsLater = askLater(async () => {
    const link = getLink();
    if (!link) return;
    await take(request(link.href));
    // A press that seemed lost can still arrive, and the list then lacks the ticket.
    const open = [...closings].filter(
      ([id, { lost, isUnclear }]) => lost && (isUnclear || !isListedHere(id)),
    );
    await Promise.all(open.map(([id]) => check(id)));
  });

  async function refresh() {
    const link = list?.links.refresh;
    if (isPressed || !link) return;
    isPressed = true;
    failed = '';
    draw();
    const number = asked + 1;
    try {
      await take(follow(link, {}, AbortSignal.timeout(ANSWER_MS)));
    } catch (err) {
      failed = `Not refreshed: ${failure(err).message}.`;
      failedAt = number;
      isPressed = false;
      draw();
    }
  }

  /** Draws, and keeps the focus in the row that had it. Safari gives a button that he clicks no focus, so `pressed` names its ticket. */
  function drawRows(pressed?: string) {
    const { activeElement } = document;
    const id =
      activeElement?.closest('.tickets li')?.id ??
      (pressed && activeElement === document.body ? rowId(pressed) : '');
    draw();
    if (!id || document.activeElement !== document.body) return;
    const row = document.getElementById(id);
    (
      row?.querySelector<HTMLButtonElement>('.undo, .close') ??
      row?.querySelector<HTMLElement>('[tabindex]') ??
      document.querySelector<HTMLElement>('.tickets > summary')
    )?.focus({ preventScroll: true });
  }

  const isNoReply = (status?: number) => status === 0 || (status !== undefined && status >= 500);

  /** Puts what the server said in the row, and says it. */
  function settle(number: string, next: Omit<Closing, 'since'>, pressed?: string) {
    said =
      next.problem ||
      (next.step === 'closed'
        ? `${number} is closed as ${next.state}.`
        : `${number} is open again as ${next.state}.`);
    closings.set(number, { ...next, since: asked });
    drawRows(pressed);
  }

  /** Sends what he presses to close a ticket or to take that back. */
  async function send(number: string, closing: Omit<Closing, 'since'>, link: Link, body: Press) {
    const from = closings.get(number);
    if (!from) return;
    said = '';
    closings.set(number, { ...closing, lost: undefined, isUnclear: false, since: Infinity });
    drawRows(number);
    let next: Omit<Closing, 'since'>;
    try {
      const { state, back } = readClosing(await follow(link, body, AbortSignal.timeout(ANSWER_MS)));
      const problem =
        back && state !== body.state
          ? `You closed it as ${state} before, so this press changed nothing.`
          : '';
      next = back
        ? { step: 'closed', state, ...back, ask: closing.ask, problem }
        : { ...closing, state };
    } catch (error) {
      const err = failure(error);
      next = isNoReply(err.status)
        ? {
            ...from,
            problem: 'No reply from the server, so this is perhaps not saved. You can press again.',
            lost: body,
            isUnclear: true,
          }
        : {
            ...from,
            ...(err.status === 409 && {
              step: 'refused',
              undo: undefined,
              lost: undefined,
              isUnclear: false,
            }),
            problem: `${err.message}.`,
          };
    }
    settle(number, next, number);
    askTicketsLater(0);
  }

  /** Asks what became of a press whose reply did not come. What he pressed since then counts more than the answer. */
  async function check(number: string) {
    const current = closings.get(number);
    if (!current?.ask || !current.lost) return;
    const { ask, lost } = current;
    const closing = { ...current };
    closings.set(number, closing);
    const isUndo = lost.closedAt !== undefined;
    let next: Omit<Closing, 'since'>;
    try {
      const answer = await request(ask.href);
      const { state, back } = readClosing(answer);
      if (!isObject(answer) || typeof answer.isOpen !== 'boolean') throw unreadable();
      if (back) {
        const problem = isUndo ? `${number} is still closed as ${state}. You can press again.` : '';
        next = { step: 'closed', state, ...back, ask, problem };
      } else if (!answer.isOpen)
        next = { step: 'refused', problem: `${number} changed in between and is ${state} now.` };
      else if (isUndo) next = { ...closing, step: 'undoing', state, problem: '', lost: undefined };
      else
        next = {
          ...closing,
          isUnclear: false,
          problem: `Not closed: ${number} is ${state}. You can press again.`,
        };
    } catch (error) {
      const err = failure(error);
      if (isNoReply(err.status)) throw error;
      next = { ...closing, isUnclear: false, problem: `${err.message}.` };
    }
    if (closings.get(number) !== closing) return;
    settle(number, next);
    if (!next.lost) askTicketsLater(0);
  }

  function toggleClosing({ number, links }: TicketRow) {
    said = '';
    if (closings.get(number)?.step === 'choosing') closings.delete(number);
    else if (links?.close)
      closings.set(number, {
        step: 'choosing',
        link: links.close,
        ask: links.closing,
        since: Infinity,
      });
    drawRows(number);
  }

  /** Lets the closed tickets go when he closes the list. */
  function forgetClosed(open: boolean) {
    if (open) return;
    for (const [number, { step }] of closings)
      if (step === 'closed' || step === 'refused') closings.delete(number);
    said = '';
    draw();
  }

  /**
   * The tickets in the order of the server. While the form of one is open, or he closes one, no row moves and that ticket
   * stays, because a field that moves in the document loses the focus.
   */
  function arrange() {
    const all = list?.tickets ?? [];
    const open = [...talk.openTickets(), ...closings.keys()];
    const held =
      open.length || list === drawn ? [...rows.map(({ number }) => number), ...open] : [];
    const find = (tickets: TicketRow[], number: string) =>
      tickets.find((ticket) => ticket.number === number);
    rows = [...new Set([...held, ...all.map(({ number }) => number)])].flatMap(
      (number) =>
        find(all, number) ??
        (open.includes(number) ? { ...find(rows, number), number, links: {} } : []),
    );
    drawn = list;
    return rows;
  }

  const ageOfList = () => (list?.readAt == null ? 0 : list.now - list.readAt + Date.now() - gotAt);

  /** What is wrong with the files on this Mac, in words. */
  const troubleHere = ({ trouble: why, damaged = [], conflicts = [], hidden = [] }: TicketList) =>
    [
      why,
      damaged.length ? `Cannot be read: ${names.format(damaged)}.` : '',
      ...conflicts.map(
        ({ name, number }) =>
          `A sync kept a second version of ${number}, which is not in the list: ${name}.`,
      ),
      hidden.length
        ? `${names.format(hidden)} in Linear ${hidden.length === 1 ? 'has' : 'have'} the number of a ticket on this Mac, so only Linear shows ${hidden.length === 1 ? 'it' : 'them'}.`
        : '',
    ]
      .filter(Boolean)
      .join(' ');

  /** What is wrong with Linear, in words. */
  function trouble({ problem, readAt }: TicketList, age: number) {
    if (!problem) return failed;
    const from = readAt === null ? '' : ` This is from ${clockTime(readAt)}, ${duration(age)} ago.`;
    switch (problem.kind) {
      case 'silent':
        return `Linear does not answer.${from} The page tries again by itself.`;
      case 'paused':
        return `Linear asked for a pause until ${clockTime(problem.until)}.${from}`;
      case 'refused':
        return `Linear refuses the key.${from}`;
      case 'unreadable':
        return `The server cannot read the key.${from}`;
    }
  }

  /** What there is to show, or nothing while there is no list. `count` is empty while it is not known. */
  function look() {
    if (!getLink()) list = null;
    const shown = arrange();
    if (!getLink() && !shown.length) return null;
    const here = list ? troubleHere(list) : '';
    // A repository that uses no tickets shows the list only while a file is in it.
    if (!getPlace() && !shown.length && !here) return null;
    const { teams = [], tickets: all = null, readAt, hasMore, isLocal } = list ?? {};
    const hasTeams = list === null || isLocal || teams.length > 0;
    // The files on this Mac come before the first answer of Linear.
    const isKnown = all !== null && (isLocal || !teams.length || readAt !== null);
    const isStale = Boolean(hasTeams && list?.problem);
    return {
      shown,
      isKnown,
      hasTeams,
      isStale,
      here,
      count: (hasTeams || shown.length) && isKnown ? `${all.length}${hasMore ? '+' : ''}` : '',
      late: isStale || list?.trouble ? (isKnown ? 'Not up to date' : 'Not loaded') : '',
    };
  }

  function closeAs(ticket: TicketRow, closing: Closing, to: 'Done' | 'Canceled') {
    if (closing.step === 'closing' || !closing.link || !ticket.state) return;
    void send(ticket.number, { ...closing, step: 'closing', to, problem: '' }, closing.link, {
      number: ticket.number,
      state: to,
      was: ticket.state,
    });
  }

  function undo(number: string, closing: Closing) {
    const { step, state, undo, link } = closing;
    if (step !== 'undoing' && undo && link)
      void send(number, { step: 'undoing', state, undo, link }, link, undo);
  }

  return {
    getLink,
    getPlace,
    workOf,
    talk,
    look,
    refresh,
    forgetClosed,
    toggleClosing,
    closeAs,
    undo,
    list: () => list,
    said: () => said,
    isPressed: () => isPressed,
    wasLocal: () => wasLocal,
    closingOf: (number: string) => closings.get(number),
    ageOfList,
    trouble,
    names,
    /** Follows a new view, which has the link only while there can be tickets. */
    follow(this: void) {
      // A list that waits for a change elsewhere plans no request, and the page can have missed the news of that change.
      if (getLink() && (list?.askAgainIn === undefined || getNamed().join() !== named))
        askTicketsLater(0);
    },
    ask: () => askTicketsLater(0),
  };
}

export type TicketState = ReturnType<typeof ticketState>;

/**
 * `getLink` gives the link to the tickets from the last view, or nothing while the tenant has none, `workOf` the workstream
 * that a ticket is in, `getPlace` where the settings put a new one, or nothing for None, `getNamed` the numbers of the tickets that the brief names, `talk` the conversations, and `draw` draws the page.
 */
export function tickets(options: Options) {
  const state = ticketState(options);
  return {
    Tickets: Tickets.bind(null, state),
    TicketsButton: TicketsButton.bind(null, state),
    TicketStates: TicketStates.bind(null, state),
    DraftTicket: DraftTicket.bind(null, state),
    follow: state.follow,
    ask: state.ask,
  };
}
