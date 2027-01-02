import { report } from '../src/pulls/report.ts';
import { liveWaiters } from '../waiter.ts';
import { recordChecks } from '../src/pulls/news.ts';
import { choose, enabled, lines, pulls, urls } from '../src/pulls/pulls.ts';
import { quietLines, recordQuiet } from '../src/quiet/news.ts';
import { Watch, type WatchedDesk } from '../src/quiet/watch.ts';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { isAbsolute, join } from 'node:path';
import * as Effect from 'effect/Effect';
import { Hono } from 'hono';
import { isSameItem, sameWords, sends, wordsAsked } from '../answer.mjs';
import { readAttachmentBody, storeAttachment } from '../attach.ts';
import { show } from '../excerpt.ts';
import { type AgentPane, focusPane, parseAgentPane } from '../hosts.ts';
import { fromPage, HttpError, InputError, isRecord, readJsonBody, readRegularFile, sendAsset, sendAttachmentIn, sendHandoff, sendJson, sendText } from '../http.ts';
import { defaultPlace, hasTeams, isTicketNumber, type Place, ticketRef, type TicketRef, ticketWarning } from '../linear.ts';
import { hasNotebook, hasTicket, hasTickets, isOpen, kindOf, type LocalTicket, makeTicket, minute, moveAsAgent, moveOnPage, readTickets, ticketFrom, ticketText, undoOf } from '../local-tickets.ts';
import { keepPictures, sendPicture } from '../pictures.ts';
import type { Links, OpenItem, Page, Related, Request, Site, Tabs } from '../server.ts';
import { THREAD_WARNING, threadIn, type ThreadRef } from '../slack/thread.ts';
import * as approvals from '../src/answers/approvals.ts';
import { createsOf, mayBeInLinear } from '../src/answers/approvals.ts';
import { answerView, attachmentView, type Saved, type SaveReply, withUpload } from '../src/answers/changes.ts';
import { answerable, attachmentsFor, carryOver, type Desk, isPast, type Kept } from '../src/answers/desk.ts';
import * as answers from '../src/answers/files.ts';
import {
  briefFor, currentBrief, draftSaved, hasTimeOfClaim, isClaimed, messagesIn, nextNumber, noteSaved, notHandled, numbered, readBrief, readDesk,
  readSubmission, submissionPath, submissionsOf, submitKeys, unlessDamaged, wholeSubmission,
} from '../src/answers/files.ts';
import { mounted, notFound, pageOnly, type PageEnv, refuseHead, sent } from '../src/http/routes.ts';
import { noteMode, noteSubmission } from '../src/telemetry/counting.ts';
import { answersIn, type ClaimedSubmission, type Submission } from '../src/answers/submission.ts';
import { builtPage, DamagedFile, dirId as deskId, home, readSaved, writeJson } from '../store.ts';
import { compareTenantOrder, readTenantOrder } from '../tenant-order.ts';
import { nameOfKey, requireOwner, shows, tenantKey, tenantName, tenantPath } from '../tenant.ts';
import { shellQuote, type Unread, unreadAnswers } from '../unread.ts';
import {
  type Brief,
  decisionsOf,
  figuresOf,
  type Item,
  itemsOf,
  parseBrief,
  picturesOf,
  settledKey,
  unfinishedNeeds,
  type Workstream,
} from './brief.ts';
import {
  appendEntry, type Conversations, conversationsOf, type Line, MAX_TEXT, type Message, parseEntry, parseMessage,
  readEntries, type SentMessage, takesThread, titleOf,
} from './conversation.ts';
import { historyOf } from './history.ts';
import { Caller, refusalFor } from './handover.ts';
import { closesOld, type EaState, Launcher, recordFirstWrite, recordPane, setClosesOld, unfit } from './launch.ts';
import { type Answered, type PastAnswer, pastAnswers } from './log.ts';
import { ticketsOf } from './ticket-state.mjs';
import { dropReworded, hasLater, laterOf, marksOf, setLater, takeBack } from './later.ts';
import { readMemory } from './memory.ts';
import type { DeskFacts } from './next.ts';
import { buildersOf } from '../src/helpers/builders.ts';
import { parallelOf, setParallel } from './parallel.ts';
import { setStar, starsOf } from './stars.ts';

export { requireSubmission } from '../src/answers/approvals.ts';
export { numbered } from '../src/answers/files.ts';
export type { ClaimedSubmission, SentWorkstream, Submission } from '../src/answers/submission.ts';

const run = Effect.runSync;

const MOUNT = 'ea/';

/** The desk's page below the token, among the pages of the tenant the server keeps for it. */
export const deskPath = (dir: string) => deskHref('', deskId(dir), desks()[deskId(dir)]?.tenant);

const deskHref = (root: string, id: string, tenant: string | undefined) =>
  `${root}${tenantPath(tenant)}${MOUNT}${id}/`;

export const hasBrief = (dir: string) => {
  try {
    return numbered(join(dir, 'briefs')).length > 0;
  } catch {
    return false;
  }
};

const safeCurrentBrief = (dir: string) => unlessDamaged(dir, () => currentBrief(dir));

const draftsIn = (brief: Brief, desk: Desk) =>
  [...answerable(brief)].filter(([key, item]) => desk.drafts[key] && sends(item, desk.drafts[key])).length +
  (desk.notes.trim() ? 1 : 0);

const writeDesk = (dir: string, desk: Desk): void => run(answers.writeDesk(dir, desk));

export const hasUnclaimed = (dir: string): boolean => answers.unclaimed(dir) !== null;

/** Takes the oldest submission no `wait` has printed, which only one `wait` can. */
export const claimSubmission = (dir: string): ClaimedSubmission | null => run(answers.claimSubmission(dir));

/** Marks submission `n` handled, auto-claiming it if no `wait` has claimed it yet. */
export const markHandled = (dir: string, n: number): void => run(answers.markHandled(dir, n));

function readAnswered(dir: string, n: number): Answered {
  const { brief, submission } = readSubmission(dir, n);
  return { n, submission, briefNumber: brief, brief: readBrief(dir, brief) };
}

/** Every submission, claimed or not, with the brief it answers. */
export const allSubmissions = (dir: string): Answered[] =>
  numbered(join(dir, 'submissions')).map((n) => readAnswered(dir, n));

/** What a ticket on this Mac says of the idea that it came from. */
const ideaOf = (dir: string, workstream: string) => `${deskId(dir)}/${workstream}`;

function conversationsIn(dir: string, brief: Brief, all?: string | null): Conversations {
  const { names, started } = historyOf(dir, numbered(join(dir, 'briefs')));
  return conversationsOf(dir, { brief, messages: messagesIn(dir), names, started, all });
}

/** The number of past answers by workstream, and how many submissions could not be read. It reads no brief, because each view asks for it. */
function pastCounts(dir: string, desk: Desk): { counts: Map<string, number>; unreadable: number } {
  const counts = new Map<string, number>();
  let unreadable = 0;
  for (const n of submissionsOf(dir)) {
    try {
      const { submission } = readSubmission(dir, n);
      const found = submission.workstreams.map((ws): [string, number] =>
        [ws.id, answersIn(ws).filter(([key]) => isPast(desk, key, submission)).length]);
      for (const [id, count] of found) counts.set(id, (counts.get(id) ?? 0) + count);
    } catch {
      unreadable += 1;
    }
  }
  return { counts, unreadable };
}

/** The past answers of a workstream, newest first, and the submissions that a damaged or missing file hides. */
function pastOf(dir: string, workstream: string, at: string): { answers: PastAnswer[]; unreadable: number[] } {
  const desk = readDesk(dir);
  const unreadable: number[] = [];
  const answers = submissionsOf(dir).reverse().flatMap((n) => {
    try {
      const { submission } = readSubmission(dir, n);
      if (!submission.workstreams.some((ws) => ws.id === workstream)) return [];
      return pastAnswers(readAnswered(dir, n), workstream, (key) => isPast(desk, key, submission))
        .map((a) => (a.attachments?.length
          ? { ...a, attachments: a.attachments.map((file) => attachmentView(file, at)) }
          : a));
    } catch {
      unreadable.push(n);
      return [];
    }
  });
  return { answers, unreadable };
}

/** What the user approved in submission `n` for the item `key`, or throws because it does not stand now. */
export const approvalIn = (dir: string, n: number, key: string) =>
  approvals.approvalIn(dir, n, key, (workstream, approvedAt) => madeHere(dir, workstream, approvedAt));

/** Uses up the approval of a new ticket. Linear cannot tell a second create from the first, unlike a comment with an id. */
export const takeApproval = (dir: string, n: number, key: string, title: string): void => {
  run(approvals.takeApproval(dir, n, key, title));
};

/**
 * Why the ticket that an idea has on this Mac allows no create in Linear on an approval of `approvedAt`. One that is
 * canceled leaves the idea free, but an approval from before it stays ended.
 */
function madeHere(dir: string, workstream: string, approvedAt: string): string | undefined {
  const tenant = tenantOfDesk(dir);
  if (!tenant || !(defaultPlace(tenantKey(tenant)) === 'local' || hasNotebook())) return undefined;
  let made: LocalTicket | undefined;
  try {
    made = ticketFrom(tenantKey(tenant), ideaOf(dir, workstream));
  } catch (err) {
    return (err as Error).message;
  }
  if (!made) return undefined;
  if (made.state !== 'Canceled') return `${made.number} on this Mac is the ticket of this idea, ${made.file}. Only when he wants one in Linear all the same, move it to Canceled and ask again in new words`;
  return Date.parse(made.history[0]?.at) > Date.parse(approvedAt) ? `${made.number} was made on this Mac after this approval, which ended it. Ask again in new words` : undefined;
}

/** An idea saved for later waits for no agent: the page lists it, and the next EA puts it in the backlog. */
const needsReading = ({ message }: { message?: { mode: string } }) => message?.mode !== 'later';

/** When the user sent the oldest submission that is not handled, null when there is none, or undefined when that cannot be read. */
function oldestIn(dir: string): string | null | undefined {
  try {
    const { unread, unhandled } = notHandled(dir);
    // An empty claim is from before the handled marks, so nobody knows whether that one is still open.
    const claimed = unhandled.filter((n) => hasTimeOfClaim(dir, n));
    const sent = [...unread, ...claimed].map((n) => readSubmission(dir, n).submission);
    return sent.filter(needsReading).map(({ submittedAt }) => submittedAt).sort()[0] ?? null;
  } catch {
    return undefined;
  }
}

/**
 * The items that the user has not decided. Unlike in `waits`, a draft can still change, and a note alone or
 * "Explain this" decides nothing.
 */
const undecidedIn = (brief: Brief, desk: Desk): string[] =>
  brief.workstreams.flatMap((ws) => itemsOf(ws).map(({ item }) => `${ws.id}/${item.id}`))
    .filter((key) => desk.drafts[key] || !desk.sent[key]?.picked.length);

/** The items that the user put off and has not decided since. */
export function putOffIn(dir: string): string[] {
  const { brief } = currentBrief(dir)!;
  const later = laterOf(dir, answerable(brief));
  return undecidedIn(brief, readDesk(dir)).filter((key) => later.has(key));
}

/** The numbers of the tickets whose work is open on the brief. */
export function ticketsInWork(dir: string): string[] {
  const { ticketWork, open } = conversationsIn(dir, currentBrief(dir)!.brief);
  return Object.keys(ticketWork).filter((number) => open.has(ticketWork[number]));
}

export function deskFacts(dir: string): DeskFacts {
  const { unread, unhandled } = notHandled(dir);
  const messages = new Map(messagesIn(dir).map((m) => [m.n, m.message]));
  const at = (n: number) => {
    const message = messages.get(n);
    return { n, path: submissionPath(dir, n), ...(message && { message: { workstream: message.workstream, mode: message.mode } }) };
  };
  const desk = readDesk(dir);
  const { n, brief } = currentBrief(dir)!;
  const { offBrief, saved } = conversationsIn(dir, brief);
  const { names } = historyOf(dir, numbered(join(dir, 'briefs')));
  const putOff = putOffIn(dir);
  const after = unfinishedNeeds(brief);
  const requests = offBrief.filter(({ id }) => !names.has(id)).map(({ id }) => id);
  const stars = starsOf(dir);
  return {
    unread: unread.map((n) => ({ ...at(n), ...(!wholeSubmission(dir, n) && { isDamaged: true }) })),
    unhandled: unhandled.map(at),
    open: undecidedIn(brief, desk).length - putOff.length,
    putOff,
    vetoable: brief.workstreams.flatMap((ws) => decisionsOf(ws).filter((d) => !desk.sent[settledKey(ws, d.item)])).length,
    drafts: draftsIn(brief, desk),
    requests,
    saved: saved.length,
    parallel: parallelOf(dir),
    builders: buildersOf(tenantKey(knownTenantOf(dir))),
    starred: [...brief.workstreams.filter((ws) => ws.status !== 'done').map((ws) => ws.id), ...requests].filter((id) => stars.includes(id)),
    latestBrief: join(dir, 'briefs', `${n}.json`),
    tasks: brief.workstreams.flatMap((ws) => ws.tasks.map((t) => ({ ...t, workstream: ws.id, after: after(t) }))),
  };
}

/**
 * The submissions no `wait` has printed, and the workstreams the late ones answer. A note alone answers none.
 * A submission that cannot be read must not take the brief with it.
 */
function unreadIn(dir: string): (Unread & { workstreams: string[] }) | null {
  try {
    const valid = new Map<number, Submission>();
    const files: { n: number; path: string }[] = [];
    for (const n of numbered(join(dir, 'submissions'))) {
      if (isClaimed(dir, n)) continue;
      try {
        const { submission } = readSubmission(dir, n);
        if (!needsReading(submission)) continue;
        valid.set(n, submission);
        files.push({ n, path: submissionPath(dir, n) });
      } catch {
        // Skip damaged submissions so healthy ones still surface without alerting on unreadable files.
      }
    }
    const unread = unreadAnswers(files, { where: 'the brief', command: 'ea-page wait', dir });
    if (!unread) return null;
    const workstreams = unread.late.flatMap((n) => (valid.get(n)?.workstreams ?? []).map((ws) => ws.id));
    return { ...unread, workstreams: [...new Set(workstreams)] };
  } catch {
    return null;
  }
}

const desksPath = () => join(home(), 'desks.json');
type DeskEntry = {
  dir: string;
  /** The tenant of the first brief. Desks from older versions lack it. */
  tenant?: string;
  /** The pane of the agent that pushed the latest brief, when there was one. */
  agentPane?: AgentPane;
};

/** Every desk by id. A desk saved by an older version is only its folder. */
const desks = (): Record<string, DeskEntry> => {
  const saved = readSaved(desksPath(), isRecord) ?? {};
  return Object.fromEntries(
    Object.entries(saved as Record<string, string | DeskEntry>).map(([id, desk]) => [id, typeof desk === 'string' ? { dir: desk } : desk]),
  );
};

/** The desks for what every page asks, which must go on without the list. */
const knownDesks = () => unlessDamaged(home(), desks) ?? {};

/** The folder of every desk, also of one without a brief. */
export const deskDirs = (): string[] => Object.values(desks()).map(({ dir }) => dir);

/** The desks of a tenant that have a brief, the one with the newest brief last. */
const shownDesks = (tenant: string | null, all = knownDesks()) =>
  Object.entries(all)
    .filter(([, desk]) => hasBrief(desk.dir) && shows(tenant, desk.tenant))
    .map(([id, desk]) => ({ id, ...desk }));

function isUnanswered(kind: Item['kind'], key: string, desk: Desk): boolean {
  const answer = desk.drafts[key] ?? desk.sent[key];
  if (!answer) return true;
  return answer.picked.length === 0 && (kind === 'action' || (answer.notes.trim() === '' && !answer.unclear));
}

/** How many items of a workstream wait on the user. One that he put off waits on nobody. */
const waitingIn = (ws: Workstream, desk: Desk, later: Set<string>, asked = itemsOf(ws)): number =>
  asked.filter(({ kind, item }) => {
    const key = `${ws.id}/${item.id}`;
    return !later.has(key) && isUnanswered(kind, key, desk);
  }).length;

function waitingOn(dir: string, brief = safeCurrentBrief(dir)?.brief): number {
  if (!brief) return 0;
  const [desk, later] = [readDesk(dir), laterOf(dir, answerable(brief))];
  return brief.workstreams.reduce((sum, ws) => sum + waitingIn(ws, desk, later), 0);
}

/** The newest desk of a tenant that has a brief, or null if none exists. */
export const newestDesk = (tenant: string): string | null =>
  shownDesks(tenant, desks()).at(-1)?.dir ?? null;

export const tenantOfDesk = (dir: string): string | undefined => desks()[deskId(dir)]?.tenant;

/** The tenant of a desk for a command that must go on without the list. An approval needs `tenantOfDesk`, which then throws. */
export const knownTenantOf = (dir: string): string | undefined => knownDesks()[deskId(dir)]?.tenant;

/** What `list` prints for each desk of a tenant, the one with the newest brief last. */
export const listDesks = (tenant: string) =>
  shownDesks(tenant, desks()).map(({ dir }) => {
    try {
      const { n, brief } = currentBrief(dir)!;
      return { dir, title: brief.title, n, waiting: waitingOn(dir, brief) };
    } catch (err) {
      return { dir, damage: (err as Error).message };
    }
  });

function waiting(tenant: string): number | null {
  const newest = shownDesks(tenant).at(-1);
  return newest ? unlessDamaged(newest.dir, () => waitingOn(newest.dir)) ?? 0 : null;
}

function doing(tenant: string): number {
  const newest = shownDesks(tenant).at(-1);
  if (!newest) return 0;
  return unlessDamaged(newest.dir, () =>
    currentBrief(newest.dir)!.brief.workstreams.flatMap((ws) => ws.tasks).filter((t) => t.state === 'doing').length) ?? 0;
}

const tellLive: Page['tellLive'] = (tabs, terminals) => {
  for (const { id, dir, agentPane } of shownDesks(null)) {
    const sessions = unlessDamaged(dir, () => currentBrief(dir)!.brief.workstreams.flatMap((ws) => ws.sessions.map((s) => s.terminal))) ?? [];
    if ([agentPane?.id, ...sessions].some((terminal) => terminal !== undefined && terminals.has(terminal))) tabs.send(id, { kind: 'live' });
  }
};

/** The workstreams that list the agent session in a terminal. */
function related(terminal: string, root: string): Related[] {
  return shownDesks(null).reverse().flatMap(({ id, dir, tenant }) => unlessDamaged(dir, () => {
    const { brief } = currentBrief(dir)!;
    const [desk, later] = [readDesk(dir), laterOf(dir, answerable(brief))];
    return brief.workstreams
      .filter((ws) => ws.sessions.some((s) => s.terminal === terminal))
      .map((ws) => {
        const n = waitingIn(ws, desk, later);
        return {
          title: ws.name,
          href: `${deskHref(root, id, tenant)}#${ws.id}`,
          status: n ? `${n} waiting on you` : 'nothing waits on you',
          open: n > 0,
        };
      });
  }) ?? []);
}

/**
 * What the user put off on any desk, by tenant in the order of the circles. In each the newest desk comes first, and on a
 * desk what he put off last. An older desk is there too, because nothing else leads to it.
 */
export function putOffItems(root: string) {
  const order = readTenantOrder();
  return [...Map.groupBy(shownDesks(null).reverse(), ({ tenant }) => tenant)]
    .map(([tenant, owned]) => ({
      key: tenantKey(tenant),
      name: tenant === undefined ? 'No tenant' : tenantName(tenant),
      items: owned.flatMap(({ id, dir }, i) => (hasLater(dir) && unlessDamaged(dir, () => {
        const { brief } = currentBrief(dir)!;
        const items = answerable(brief);
        return marksOf(dir, items).reverse().map(([key, { at }]) => {
          const { kind, item } = items.get(key)!;
          const ws = brief.workstreams.find((w) => key.startsWith(`${w.id}/`))!;
          return {
            kind, ...wordsAsked(kind, item), workstream: ws.name, isOld: i > 0, ...(!Number.isNaN(Date.parse(at)) && { at }),
            href: `${deskHref(root, id, tenant)}?${new URLSearchParams({ later: key })}#${ws.id}`,
          };
        });
      })) || []),
    }))
    .filter(({ items }) => items.length > 0)
    .sort((a, b) => compareTenantOrder(a.key, b.key, order) || a.name.localeCompare(b.name));
}

/** The desk with the newest brief of each tenant, which is the one that the tenant's Briefs tab opens. */
const newestDesks = () => [...new Map(shownDesks(null).map((desk) => [desk.tenant, desk])).values()];

function openItems(root: string): OpenItem[] {
  return newestDesks().flatMap(({ id, dir, tenant }) => unlessDamaged(dir, () => {
    const { brief } = currentBrief(dir)!;
    return [{
      kind: 'Brief',
      title: brief.title,
      href: deskHref(root, id, tenant),
      tenant,
      waiting: waitingOn(dir, brief),
    }];
  }) ?? []);
}

const callerOf = ({ pid, start }: Record<string, unknown>) =>
  new Caller(typeof pid === 'number' ? pid : undefined, typeof start === 'string' ? start : undefined);

/** Refuses what an agent writes on a desk that is not its own now, because of a handover. */
function requirePlace(dir: string, body: Record<string, unknown>): void {
  const refusal = refusalFor(dir, callerOf(body));
  if (refusal) throw new HttpError(409, `${refusal}. Nothing was stored`);
}

function parseHandled(dir: string, value: unknown): number[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((n) => Number.isInteger(n) && existsSync(join(dir, 'submissions', `${n}.json`)))) {
    throw new HttpError(400, '"handled" must list submissions of this desk');
  }
  return value;
}

/** The number of the last brief of each desk that brought news, by which a page names the same news that it finds by itself. */
const newsIn = new Map<string, number>();

/** Tells the user which items of a new brief wait on him and are new or say something else than before. */
function notifyOfItems(
  tabs: Tabs,
  { id, tenant, n, desk, later, before, brief }: { id: string; tenant?: string; n: number; desk: Desk; later: Set<string>; before?: Brief; brief: Brief },
): void {
  const old = before && answerable(before);
  const fresh = brief.workstreams
    .map((ws) => {
      const asked = itemsOf(ws).filter((item) => {
        const was = old?.get(`${ws.id}/${item.item.id}`);
        return !isSameItem(was, item) || !sameWords(was?.item, item.item);
      });
      return { ws, count: waitingIn(ws, desk, later, asked) };
    })
    .filter(({ count }) => count > 0);
  if (!fresh.length) return;
  newsIn.set(id, n);
  const count = fresh.reduce((sum, ws) => sum + ws.count, 0);
  tabs.notify({
    id: `brief:${id}:${n}`,
    title: `${brief.title}: waiting on you`,
    body: `${count} ${count === 1 ? 'item' : 'items'} in ${fresh.map(({ ws }) => ws.name).join(', ')}.`,
    tag: `brief:${id}`,
    path: deskHref('', id, tenant),
    parts: fresh.map(({ ws }) => ws.id),
  });
}

/** Tells the user that the EA answered in a conversation, which can go on in the workstream that it was folded into. */
function notifyOfReply(tabs: Tabs, id: string, dir: string, brief: Brief, workstream: string): void {
  const { offBrief, questions, folded } = conversationsIn(dir, brief);
  const card = [...brief.workstreams, ...offBrief, ...questions].find((ws) => ws.id === (folded[workstream] ?? workstream));
  if (!card) return;
  tabs.notify({
    id: `reply:${id}:${readEntries(dir).entries.length - 1}`,
    title: `${card.name}: your EA replied`,
    body: brief.title,
    tag: `reply:${id}:${card.id}`,
    path: deskHref('', id, desks()[id].tenant),
    parts: [card.id],
  });
}

const push = async (tabs: Tabs, req: Request['req']) => {
  const body = await readJsonBody(req);
  if (typeof body.dir !== 'string' || !isAbsolute(body.dir)) {
    throw new HttpError(400, '"dir" must be an absolute path');
  }
  if (body.base !== undefined && (typeof body.base !== 'number' || !Number.isInteger(body.base) || body.base < 0)) {
    throw new HttpError(400, '"base" must be a non-negative integer');
  }
  const pushed = typeof body.tenant === 'string' && body.tenant !== '' ? body.tenant : undefined;
  const existingPath = existsSync(body.dir) ? realpathSync(body.dir) : null;
  const existingDesk = existingPath ? desks()[deskId(existingPath)] : undefined;
  requireOwner('desk', existingPath, existingDesk?.tenant, pushed);
  const before = existingPath ? currentBrief(existingPath) : null;
  const currentN = before?.n ?? 0;
  if (body.base !== undefined && currentN !== body.base) {
    throw new HttpError(
      409,
      currentN === 0
        ? `desk has no brief yet, expected brief ${body.base}`
        : `desk is at brief ${currentN}, not ${body.base}; read the latest brief before pushing`,
    );
  }
  const brief = parseBrief(body.brief);
  const agentPane = parseAgentPane(body.agentPane);
  if (existingPath) requirePlace(existingPath, body);
  const handled = existingPath ? parseHandled(existingPath, body.handled) : [];
  mkdirSync(body.dir, { recursive: true });
  const dir = realpathSync(body.dir);
  const id = deskId(dir);
  keepPictures(dir, picturesOf(brief));
  const desk = readDesk(dir);
  const carried = before ? carryOver(desk, before.brief, brief) : desk;
  if (before) writeDesk(dir, carried);
  const items = answerable(brief);
  const [laterBefore, later] = [before ? laterOf(dir, answerable(before.brief)) : new Set<string>(), laterOf(dir, items)];
  const notLater = [...laterBefore].filter((key) => !later.has(key));
  dropReworded(dir, items);
  const briefNumber = currentN + 1;
  writeJson(join(dir, 'briefs', `${briefNumber}.json`), { ...brief, pushedAt: new Date().toISOString() });
  const { [id]: existing, ...others } = desks();
  const tenant = existing?.tenant ?? pushed;
  writeJson(desksPath(), {
    ...others,
    [id]: { dir, ...(tenant && { tenant }), ...(agentPane && { agentPane }) },
  });
  recordPane(dir, agentPane);
  recordFirstWrite(dir, agentPane?.id, callerOf(body));
  for (const n of handled) markHandled(dir, n);
  tabs.send(id, { kind: 'brief' });
  notifyOfItems(tabs, { id, tenant, n: briefNumber, desk: carried, later, before: before?.brief, brief });
  tabs.linksChanged();
  return {
    brief: briefNumber,
    kept: (carried.kept ?? []).slice(desk.kept?.length ?? 0).map(({ key }) => key),
    laterDropped: notLater.filter((key) => !items.has(key)),
    laterReworded: notLater.filter((key) => items.has(key)),
    laterAgain: [...later].filter((key) => !laterBefore.has(key)),
  };
};

/** Writes the desk that a save of the page makes, and gives what the reply says besides `ok`. */
const keep = (dir: string, { desk, ...reply }: Saved): SaveReply => {
  if (desk) writeDesk(dir, desk);
  return reply;
};

/** Forgets a kept text. Another device can have dismissed it first, and a page that missed the reply asks again. */
const dismiss = (dir: string, { id }: Record<string, unknown>) => {
  if (typeof id !== 'string') throw new HttpError(400, '"id" must name a kept text');
  const desk = readDesk(dir);
  writeDesk(dir, { ...desk, kept: desk.kept?.filter((k) => k.id !== id) });
};

const parseKey = ({ key }: Record<string, unknown>): string => {
  if (typeof key !== 'string' || !/^[\w-]{8,80}$/.test(key)) throw new HttpError(400, '"key" must name the message or the Submit');
  return key;
};

const parseOn = ({ on }: Record<string, unknown>): boolean => {
  if (typeof on !== 'boolean') throw new InputError('on is not true or false');
  return on;
};

/** Gives a ticket of the list that the server has, or throws. */
type FindTicket = (number: string) => TicketRef;

const parseTicket = ({ ticket }: Record<string, unknown>): string | undefined => {
  if (ticket !== undefined && !isTicketNumber(ticket)) throw new HttpError(400, '"ticket" must be the number of a ticket');
  return ticket;
};

/** What a message can start besides words. A thread comes with a way to get its reference, which throws when it may not start, and an idea can become a ticket of `tenant`. With `linksPasted`, a Slack address in his words links its thread. */
type Starts = { ticket?: FindTicket; thread?: { id: string; find(): ThreadRef }; tenant?: string; linksPasted?: boolean };

/** `isLink` says that he chose a card for the thread, which can start the saved idea of that card too. */
const howToStart = ({ mode, size, place, ticket, thread }: Message, isLink: boolean): string => {
  if (mode === 'ask') return 'It is a question, and it starts no work: read what you need, change nothing, make no workstream or task for it, and answer him. ';
  const ofTicket = ticket ? `With it he starts work on the ${'url' in ticket ? `Linear ticket ${ticket.id}` : `ticket ${ticket.id} on this Mac, ${ticket.file}`}. ${ticketWarning(ticket)} ` : '';
  if (place === 'local') return `He asks for a new ticket on this Mac from this idea, and for nothing else: a ${size} one. It needs no approval. Make it with ea-page make-ticket. `;
  if (size) return `He asks for the draft of a new Linear ticket from this idea, and for nothing else: a ${size} one. Create nothing before he approves the draft. `;
  if (!thread) return ofTicket;
  return `${ofTicket}With it he ${isLink ? `links the Slack thread ${thread.id} to this work` : `starts work on the Slack thread ${thread.id}`} (${thread.url}). Read it and tell him what it means for the work. Only the mode build or words of his own ask for more. ${THREAD_WARNING} When it asks for a merge, a message or anything else that needs his approval, ask him on the brief first. Use Slack only to read the thread: send, react and change nothing there. If you cannot read Slack, guess nothing: tell him so in your answer and ask what the thread wants. `;
};

const howToReply = (dir: string, n: number, { workstream, mode }: Message) =>
  `To answer it there, write Markdown to a file and run ea-page reply ${shellQuote(dir)} ${workstream} <file> --handled ${n}. The ea-page skill says what each mode allows. If your copy of the skill does not have the mode ${mode}, read the skill again before you change anything.`;

/** Gives false when another server stored a submission of that number first. */
function storeMessage(dir: string, { n, brief, key }: { n: number; brief: number; key?: string }, message: Message, howToAnswer: string): boolean {
  const submission: Submission = { submittedAt: new Date().toISOString(), notes: '', workstreams: [], message, howToAnswer };
  return run(answers.storeSubmission(dir, n, { brief, ...(key && { key }), submission }));
}

/** The thread whose address he pasted, unless a card holds it or a file that cannot be read may hide such a card. */
function pastedThread(text: string): ThreadRef | undefined {
  const ref = threadIn(text);
  if (!ref || unreadableRepositories().length || threadCards('').some((card) => holdsThread(card) && card.thread === ref.id)) return undefined;
  return ref;
}

/**
 * Stores one message as a submission. A page that did not get the answer sends the same `key` again, and two devices
 * that start the same ticket or thread with the same words make one message. Other words are refused, so that they are not lost.
 */
const sendMessage = (dir: string, body: Record<string, unknown>, starts: Starts): { n: number; workstream: string } => {
  const { tenant } = starts;
  const key = parseKey(body);
  // Before anything is read, so that what another server stores after that read takes this number.
  const n = nextNumber(dir);
  const messages = messagesIn(dir);
  const known = messages.find((m) => m.key === key);
  if (known) return { n: known.n, workstream: known.message.workstream };
  const current = currentBrief(dir);
  if (!current) throw new HttpError(404, 'this desk has no brief');
  const { ids, folded, saved, ticketWork, threadLinks, open } = conversationsIn(dir, current.brief);
  const number = starts.ticket && parseTicket(body);
  const isSame = ({ message: m }: SentMessage) => m.text === body.text && m.mode === body.mode;
  /** A link to the card of a saved idea has `isNew` too, when it starts the idea. */
  const isRequest = (m: SentMessage) => m.message.isNew && messages.find(({ message }) => message.workstream === m.message.workstream) === m;
  if (number) {
    const same = messages.find((m) => m.message.ticket?.id === number && isSame(m));
    if (same) return { n: same.n, workstream: ticketWork[number] };
    if (ticketWork[number]) throw new HttpError(409, `${number} is already in work`);
  }
  const workstream = typeof body.workstream === 'string' ? folded[body.workstream] ?? body.workstream : body.workstream;
  if (starts.thread) {
    const link = threadLinks.findLast(({ id, workstream: linked }) => id === starts.thread!.id && open.has(linked));
    const same = messages.find((m) => m.n === link?.n && isSame(m) && (workstream === undefined ? isRequest(m) : link.workstream === workstream));
    if (link && same) return { n: same.n, workstream: link.workstream };
    if (typeof workstream === 'string' && !open.has(workstream)) throw new HttpError(409, 'that card is done or gone, so pick another one');
  }
  const ticket = number ? starts.ticket!(number) : undefined;
  const thread = starts.thread?.find();
  const parsed = parseMessage(dir, { ...body, workstream }, { n, known: ids, messages, ticket, thread, defaultPlace: tenant ? defaultPlace(tenantKey(tenant)) : undefined });
  const pasted = starts.linksPasted && takesThread(parsed.mode) && (parsed.isNew || open.has(parsed.workstream)) ? pastedThread(parsed.text) : undefined;
  const message = pasted ? { ...parsed, thread: pasted } : parsed;
  if (message.size) {
    if (!placesFor(tenant).some((place) => place === message.place)) throw new HttpError(409, `this repository makes no tickets ${message.place === 'local' ? 'on this Mac' : 'in Linear'}`);
    const idea = saved.find((idea) => idea.workstream === message.workstream);
    if (!idea) throw new HttpError(409, 'this idea is no longer under Saved for later');
    if (idea.asked) return { n: idea.asked, workstream: message.workstream };
  }
  const isStored = storeMessage(dir, { n, brief: current.n, key }, message,
    `The user wrote this message on the brief page. It answers no item of the brief. ${howToStart(message, pasted !== undefined || typeof workstream === 'string')}${howToReply(dir, n, message)}`);
  return isStored ? { n, workstream: message.workstream } : sendMessage(dir, body, starts);
};

/** Takes the link between a thread and a card back, and says whether there was one. Only the user can do it, so the EA hears of it as of any message. */
function unlinkThread(dir: string, body: Record<string, unknown>): boolean {
  const { workstream, thread } = body;
  const n = nextNumber(dir);
  const current = currentBrief(dir)!;
  const { threadLinks, folded } = conversationsIn(dir, current.brief);
  const id = typeof workstream === 'string' ? folded[workstream] ?? workstream : undefined;
  const link = threadLinks.find((l) => l.id === thread && l.workstream === id);
  if (!link) return false;
  const message: Message = {
    workstream: link.workstream, isNew: false, mode: 'auto', text: 'This Slack thread does not belong to this work. I took the link back.', unlinked: { id: link.id, url: link.url, linkedBy: link.n },
  };
  const isStored = storeMessage(dir, { n, brief: current.n }, message,
    `The user took the link to the Slack thread ${link.id} back: it does not belong to this work. Start nothing more that only that thread asked for, and tell him what you already did because of it. ${howToReply(dir, n, message)}`);
  return isStored || unlinkThread(dir, body);
}

/** The tabs of the running server. A command that imports this file has none. */
let openTabs: Tabs | undefined;

const quietSeconds = Number(process.env.EA_QUIET_SECONDS);
const fullTokens = Number(process.env.EA_HANDOVER_TOKENS);
const launcher = new Launcher({
  desk: (id) => desks()[id],
  ids: () => shownDesks(null).map(({ id }) => id),
  dirs: deskDirs,
  isIdle(dir) {
    const { unread, unhandled, tasks } = deskFacts(dir);
    return unread.length + unhandled.length === 0 && !tasks.some((t) => t.state === 'doing');
  },
  hasUnread: (dir) => deskFacts(dir).unread.some(needsReading),
  onChange: (id) => openTabs?.send(id, { kind: 'ea' }),
  ...(quietSeconds > 0 && { quietMs: quietSeconds * 1000 }),
  ...(fullTokens > 0 && { fullTokens }),
});

/** Removes the drafts of killed servers. Only a start does it, so that no save waits for it. */
function sweepDesks(): void {
  for (const { dir } of Object.values(knownDesks())) unlessDamaged(dir, () => Effect.runSync(answers.sweepAnswers(dir)));
}

const TEND_MS = 30_000;
async function tend(): Promise<void> {
  await launcher.tendHandovers().catch((err) => console.error(`ea: ${(err as Error).message}`));
  setTimeout(tend, TEND_MS).unref();
}
const QUIET_CHECK_MS = 5 * 60_000;

/** Starts an EA for a message or answers that have none, but not for an idea to save. What he sent is stored whatever comes of it. */
function startFor(id: string, req: Request['req'], { mode }: Record<string, unknown> = {}): void {
  if (fromPage(req) && mode !== 'later') launcher.start(id).catch((err) => console.error(`ea: ${id}: ${(err as Error).message}`));
}

/** The states in which an EA is open, or can be. */
const OPEN = new Set<EaState['state']>(['waiting', 'working', 'stuck', 'unknown']);

/** The state of the EA of a desk with how full its memory is and how a handover goes. The page asks for all at once, so a number that changes with each step causes no push. `at` is where the API of the desk is. */
async function withMemory(id: string, dir: string, at: string, { terminal, ...state }: EaState) {
  const memory = OPEN.has(state.state) ? await readMemory(dir, terminal) : undefined;
  const news = launcher.news(id, memory);
  const lines = quietLines(dir, desks()[id]?.tenant);
  const quiet = lines.length ? { quiet: lines } : {};
  if (news?.state !== 'taken') return { ...state, ...quiet, memory, handover: news };
  const { endable, ...handover } = news;
  const links: Links = endable === undefined ? {} : { close: { href: `${at}close-old?handover=${endable}`, method: 'POST' } };
  return { ...state, ...quiet, memory, handover: { ...handover, links } };
}

/** The page of a tenant without a brief has this in place of the id of a desk. */
const NEW_DESK = 'new-';
const canBegin = (tenant: string) => unfit(tenant) === null;

/** Where the page of a tenant without a brief leads once there is one. */
function movedTo({ root }: Site, tenant: string): string | undefined {
  const newest = shownDesks(tenantKey(tenant)).at(-1);
  return newest && deskHref(root, newest.id, tenant);
}

/** Makes a desk for a tenant that has none, with a brief that only says so, because everything on a desk belongs to a brief. */
function makeDesk(tenant: string): string {
  const { AI_NOTEBOOK_PATH: notebook } = process.env;
  const others = desks();
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString();
  const stamp = local.slice(0, 16).replace('T', '-').replace(':', '');
  const name = join(realpathSync(notebook!), '_bulk', 'ea', `${stamp}-ea-page`);
  let dir = name;
  for (let i = 2; existsSync(dir); i += 1) dir = `${name}-${i}`;
  const brief: Brief = {
    title: tenantName(tenant), asOf: now.toISOString(), summary: 'Your EA has not written a brief here yet.', workstreams: [],
  };
  writeJson(join(dir, 'briefs', '1.json'), { ...brief, pushedAt: now.toISOString() });
  writeJson(desksPath(), { ...others, [deskId(dir)]: { dir, tenant } });
  return dir;
}

/** Sends a message to the newest desk of a tenant, or to one that it makes. */
function sendToTenant(site: Site, req: Request['req'], tenant: string, body: Record<string, unknown>, starts: Starts) {
  const key = tenantKey(tenant);
  // Another device can have made the desk while the body arrived.
  let dir = shownDesks(key).at(-1)?.dir;
  if (!dir) {
    const number = starts.ticket && parseTicket(body);
    parseMessage('/', body, { n: 1, known: new Set(), messages: [], ticket: number ? starts.ticket!(number) : undefined, thread: starts.thread?.find() });
    dir = makeDesk(tenant);
  }
  const sent = sendMessage(dir, body, starts);
  const id = deskId(dir);
  site.tabs.send(NEW_DESK + key, { kind: 'conversation' });
  site.tabs.send(id, { kind: 'conversation' });
  site.tabs.linksChanged();
  startFor(id, req, body);
  return { ...sent, id };
}

const cardHref = (root: string, id: string, tenant: string | undefined, workstream: string) =>
  `${deskHref(root, id, tenant)}#${encodeURIComponent(workstream)}`;

/** A repository that can take a thread, with the open cards of its newest brief. The id of a card is `<desk>/<workstream>`. */
export type Repository = { key: string; name: string; cards: { id: string; name: string }[] };

export const repositoriesOf = (tenants: string[]): Repository[] =>
  tenants.flatMap((tenant) => {
    const key = tenantKey(tenant);
    const desk = shownDesks(key).at(-1);
    if (!desk && !canBegin(tenant)) return [];
    const current = desk ? safeCurrentBrief(desk.dir) : null;
    const open = desk && current ? [...conversationsIn(desk.dir, current.brief).open] : [];
    return [{ key, name: tenantName(tenant), cards: open.map(([id, name]) => ({ id: `${desk?.id}/${id}`, name })) }];
  });

/** For each desk, up to which submission it was read for a thread, and whether there was one. A stored submission never changes. */
const readForThreads = new Map<string, { last: number; hasThread: boolean }>();
function hasThread(dir: string): boolean {
  const all = submissionsOf(dir);
  let known = readForThreads.get(dir);
  if (!known || known.last > (all.at(-1) ?? 0)) known = { last: 0, hasThread: false };
  readForThreads.set(dir, known);
  let isWhole = true;
  for (const n of all) {
    if (known.hasThread) break;
    if (n <= known.last) continue;
    try {
      known.hasThread = readSubmission(dir, n).submission.message?.thread !== undefined;
      if (isWhole) known.last = n;
    } catch {
      // It can be repaired, so this one and those after it are read again.
      isWhole = false;
    }
  }
  return known.hasThread;
}

/** The card that a thread is linked to. `isOpen` is false once it is done or off the brief, and `isOld` says that its repository has a newer brief. */
export type ThreadCard = { thread: string; at: string; name: string; repository: string; href: string; isOpen: boolean; isOld: boolean };

/** Whether a card keeps its thread from starting again. One on an older brief does not, because the desk can be left for good. */
export const holdsThread = ({ isOpen, isOld }: ThreadCard) => isOpen && !isOld;

/** The links of all desks, also of older ones, where an EA can still be at work. */
export function threadCards(root: string): ThreadCard[] {
  const newest = new Set(newestDesks().map(({ id }) => id));
  return shownDesks(null).filter(({ dir }) => hasThread(dir)).flatMap(({ id, dir, tenant }) => {
    const current = safeCurrentBrief(dir);
    if (!current) return [];
    const { threadLinks, open, offBrief, saved } = conversationsIn(dir, current.brief);
    const names = new Map([
      ...saved.map((idea) => [idea.workstream, titleOf(idea)] as const),
      ...[...current.brief.workstreams, ...offBrief].map(({ id, name }) => [id, name] as const),
    ]);
    return threadLinks.map(({ id: thread, at, workstream }) => ({
      thread, at,
      name: names.get(workstream) ?? workstream,
      repository: tenant ? tenantName(tenant) : '',
      href: cardHref(root, id, tenant, workstream),
      isOpen: open.has(workstream),
      isOld: !newest.has(id),
    }));
  });
}

/** The file of a desk without which nobody can tell which threads are in work there. */
function unreadableIn(dir: string): string | undefined {
  try {
    currentBrief(dir);
  } catch {
    return `briefs/${numbered(join(dir, 'briefs')).at(-1)}.json`;
  }
  const lost = submissionsOf(dir).find((n) => {
    try {
      readSubmission(dir, n);
      return false;
    } catch {
      return true;
    }
  });
  return lost === undefined ? undefined : `submissions/${lost}.json`;
}

/** The repositories where a thread can be in work without a sign of it, each with the first file that cannot be read. */
export const unreadableRepositories = (): { name: string; file: string }[] =>
  newestDesks().flatMap(({ dir, tenant }) => {
    const file = tenant && unreadableIn(dir);
    return file ? [{ name: tenantName(tenant), file }] : [];
  });

/** Starts work on a Slack thread in the repository of `body`, or links it to a card there. Gives the way to the card. */
export function sendThread(site: Site, req: Request['req'], body: Record<string, unknown>, find: () => ThreadRef): { href: string } {
  const { repository, thread, card } = body;
  if (typeof thread !== 'string') throw new HttpError(400, '"thread" must name a thread of the list');
  if (card !== undefined && typeof card !== 'string') throw new HttpError(400, '"card" must name a card');
  const key = parseKey(body);
  // First of all, because what he sent is stored whatever became of the card, the desk or the list since then.
  for (const desk of typeof repository === 'string' ? shownDesks(repository) : []) {
    const known = messagesIn(desk.dir).find((m) => m.key === key);
    if (known) return { href: cardHref(site.root, desk.id, desk.tenant, known.message.workstream) };
  }
  const tenant = site.tenants().find((t) => tenantKey(t) === repository);
  const newest = tenant ? shownDesks(tenantKey(tenant)).at(-1) : undefined;
  if (!tenant || (!newest && !canBegin(tenant))) throw new HttpError(409, 'that repository cannot take work now, so pick another one');
  const [lost] = unreadableRepositories();
  if (lost) throw new HttpError(409, `${lost.file} of the brief of ${lost.name} cannot be read, so nobody can tell whether this thread is in work. Ask an agent to repair that file, then try again`);
  const [desk, workstream] = card?.split('/') ?? [];
  if (card !== undefined && (desk !== newest?.id || !workstream)) throw new HttpError(409, 'that repository has a newer brief now, so pick the card again');
  const sent = sendToTenant(site, req, tenant, { ...body, workstream, attachments: undefined }, { thread: { id: thread, find } });
  return { href: cardHref(site.root, sent.id, tenant, sent.workstream) };
}

/** Where he can have the ticket of an idea made, the place of the settings first. */
function placesFor(tenant: string | undefined): Place[] {
  if (!tenant) return [];
  const key = tenantKey(tenant);
  const first = defaultPlace(key);
  const others: Place[] = [...(hasNotebook() ? ['local' as const] : []), ...(hasTeams(key) ? ['linear' as const] : [])];
  return [...new Set([...(first ? [first] : []), ...others])];
}

/** What a view says of the tickets of its tenant. A page from before the choice asks only for `isLocal`. */
function ticketPlaces(tenant: string | undefined) {
  const place = tenant && defaultPlace(tenantKey(tenant));
  return { ticketPlaces: placesFor(tenant), ...(place && { ticketPlace: place }), ...(place === 'local' && { isLocal: true }) };
}

/** The link to the tickets of a tenant, which only a tenant that uses or has some gets. `at` is where the API of its page is. */
const ticketsLink = (tenant: string | undefined, at: string): Links =>
  tenant && (defaultPlace(tenantKey(tenant)) || hasTickets(tenantKey(tenant))) ? { tickets: { href: `${at}tickets`, method: 'GET' } } : {};

/** The numbers without those of tickets on this Mac, which Linear could refuse. */
const ofLinear = (key: string, numbers?: string[]) => numbers?.filter((number) => !hasTicket(key, number, true));

const ticketsIn = (dir: string): string[] => currentBrief(dir)?.brief.workstreams.flatMap(ticketsOf) ?? [];

/** The tickets on this Mac as they are now, in the form of those of Linear. Nothing in them is as old as an answer of Linear can be. */
function localTickets(key: string, at: string, linked: string[] = []) {
  const start = { href: `${at}message`, method: 'POST' as const };
  const close = { href: `${at}close-ticket`, method: 'POST' as const };
  const about = (what: string, { number }: LocalTicket) => `${at}${what}?${new URLSearchParams({ number })}`;
  const closing = (ticket: LocalTicket) => ({ href: about('closing', ticket), method: 'GET' as const });
  const shown = (ticket: LocalTicket) => ({ isLocal: true, number: ticket.number, state: ticket.state, url: about('ticket', ticket) });
  let found: ReturnType<typeof readTickets> | null = null;
  let trouble = '';
  try {
    if (defaultPlace(key) === 'local' || hasNotebook()) found = readTickets(key);
  } catch (err) {
    trouble = `The tickets on this Mac cannot be read: ${(err as Error).message}.`;
  }
  return {
    trouble,
    damaged: found?.damaged.map(({ name }) => name) ?? [],
    conflicts: found?.conflicts ?? [],
    tickets: found?.open.map((ticket) => ({ ...shown(ticket), title: ticket.title, isStarted: ticket.state === 'In Progress', links: { start, close, closing: closing(ticket) } satisfies Links })) ?? null,
    linked: found?.all.filter(({ number }) => linked.includes(number)).map((ticket) => ({ ...shown(ticket), type: kindOf(ticket) })) ?? [],
  };
}

function localTicket(tenant: string | undefined, number: string | null): LocalTicket {
  const ticket = tenant && readTickets(tenantKey(tenant)).all.find((ticket) => ticket.number === number);
  if (!ticket) throw new HttpError(404, 'no such ticket, or its file cannot be read');
  return ticket;
}

/** Sends one ticket on this Mac to read, also a closed one. */
function sendTicket(res: ServerResponse, tenant: string | undefined, number: string | null): void {
  sendText(res, 200, ticketText(localTicket(tenant, number)), { 'cache-control': 'no-store' });
}

/** Sends what the server knows now of the tickets of a tenant. The page `id` hears when there is more. */
function sendTickets(res: ServerResponse, site: Site, tenant: string | undefined, id: string, at: string, asks: { refresh?: boolean; linked?: string[] } = {}): void {
  const { linear, root } = site;
  const key = tenant && tenantKey(tenant);
  if (!key || !ticketsLink(tenant, at).tickets) throw new HttpError(404, 'Linear is off here');
  const settings = { href: `${root}${tenantPath(tenant)}settings`, method: 'GET' as const };
  const files = localTickets(key, at, asks.linked);
  if (!linear.isOn(key)) return sendJson(res, { isLocal: true, teams: [], readAt: null, now: Date.now(), ...files, links: { settings } satisfies Links });
  const { canRefresh, tickets, linked, ...list } = linear.tickets(key, id, { ...asks, linked: ofLinear(key, asks.linked) });
  const start = { href: `${at}message`, method: 'POST' as const };
  // A number leads to one ticket everywhere on the page, so of two with the same one only the file is listed.
  const hidden = tickets?.filter(({ number }) => hasTicket(key, number)).map(({ number }) => number) ?? [];
  const ofTeams = tickets?.filter(({ number }) => !hidden.includes(number))
    .map((ticket) => ({ ...ticket, ...(ticketRef(ticket) && { links: { start } satisfies Links }) }));
  const all = [...files.tickets ?? [], ...ofTeams ?? []].sort((a, b) => Number(b.isStarted) - Number(a.isStarted));
  sendJson(res, {
    ...list, ...files, hidden,
    tickets: ofTeams || all.length ? all : null,
    linked: [...files.linked, ...linked],
    links: { ...(canRefresh && { refresh: { href: `${at}tickets/refresh`, method: 'POST' } }), settings } satisfies Links,
  });
}

function findTicket(site: Site, tenant: string | undefined, id: string, number: string): TicketRef {
  const { linear } = site;
  const key = tenant && tenantKey(tenant);
  const isHere = key && hasTicket(key, number);
  const local = isHere && readTickets(key).open.find((ticket) => ticket.number === number);
  if (local) return { id: number, file: local.file };
  if (key && (defaultPlace(key) === 'local' || isHere)) throw new HttpError(409, `${number} is not in your list of tickets now`);
  if (!key || !linear.isOn(key)) throw new HttpError(409, 'Linear is off here');
  const { tickets, isReading } = linear.tickets(key, id);
  const listed = tickets?.find((ticket) => ticket.number === number);
  const ticket = listed && ticketRef(listed);
  if (ticket) return ticket;
  if (!tickets && isReading) throw new HttpError(503, 'the tickets are still loading');
  throw new HttpError(409, tickets ? `${number} is not in your list of tickets now` : 'the server has no list of tickets now');
}

/** Reads the tickets of a desk again after the EA says that it posted an approved update. */
function followPosted({ linear }: Site, id: string, dir: string, handled: number[]): void {
  const { tenant } = desks()[id];
  const key = tenant && tenantKey(tenant);
  const isPosted = () => handled.some((n) => readSubmission(dir, n).submission.workstreams.some((ws) => ws.answers.some((a) => a.approved)));
  if (key && linear.isOn(key) && isPosted()) linear.tickets(key, id, { refresh: true, linked: ofLinear(key, ticketsIn(dir)) });
}

/** The desk on which an agent writes, or throws. */
function deskOf(body: Record<string, unknown>) {
  if (typeof body.dir !== 'string' || !isAbsolute(body.dir) || !existsSync(body.dir)) {
    throw new HttpError(400, '"dir" must be the absolute path of a desk');
  }
  const id = deskId(body.dir);
  const dir = desks()[id]?.dir;
  const current = dir && currentBrief(dir);
  if (!dir || !current) throw new HttpError(404, 'no such desk: push a brief first');
  requirePlace(dir, body);
  return { id, dir, current };
}

/** The id of the desk that an agent names, or throws. */
function knownId(dir: unknown): string {
  const id = typeof dir === 'string' && existsSync(dir) ? deskId(dir) : '';
  if (!desks()[id]) throw new HttpError(404, 'no such desk');
  return id;
}

function tellOfTickets({ tabs }: Site, key: string): void {
  for (const id of [...shownDesks(key).map((desk) => desk.id), NEW_DESK + key]) tabs.send(id, { kind: 'tickets' });
}

/** The state of a ticket on this Mac, with the way back while a closing of the user stands. */
function closingOf(ticket: LocalTicket, at: string) {
  const undo = undoOf(ticket);
  return { state: ticket.state, ...(undo && { undo, links: { undo: { href: `${at}close-ticket`, method: 'POST' } } satisfies Links }) };
}

/** Tells a page that got no reply to a press what became of it. */
function sendClosing(res: ServerResponse, tenant: string | undefined, number: string | null, at: string): void {
  const ticket = localTicket(tenant, number);
  sendJson(res, { ...closingOf(ticket, at), isOpen: isOpen(ticket) });
}

/** Closes a ticket on this Mac for the user, or takes that back. */
async function closeTicket(site: Site, req: Request['req'], res: ServerResponse, tenant: string | undefined, at: string): Promise<void> {
  const { number, state, was, closedAt } = await readJsonBody(req);
  if (!tenant) throw new HttpError(409, 'this desk belongs to no repository, so it has no tickets');
  const key = tenantKey(tenant);
  const ticket = moveOnPage(key, { number, state, was, closedAt });
  tellOfTickets(site, key);
  sendJson(res, closingOf(ticket, at));
}

/** Makes the ticket on this Mac that an idea asks for, or moves one. The server alone writes them, so that the open pages hear of it. */
const writeTicket = async (site: Site, req: Request['req']) => {
  const body = await readJsonBody(req);
  const { id, dir, current } = deskOf(body);
  const { tenant } = desks()[id];
  if (!tenant) throw new HttpError(409, 'this desk belongs to no repository, so it has no tickets');
  const agentPane = parseAgentPane(body.agentPane);
  const key = tenantKey(tenant);
  const { workstream, number, title, text } = body;
  let ticket: LocalTicket;
  if (number !== undefined) {
    ticket = moveAsAgent(key, String(number), { state: body.state, line: text, isAsked: body.isAsked === true });
  } else {
    const { folded } = conversationsIn(dir, current.brief);
    const mine = messagesIn(dir).filter(({ message }) => [message.workstream, folded[message.workstream]].includes(String(workstream)));
    if (!mine.length) throw new HttpError(404, `the user wrote no request or idea ${String(workstream)} on this desk`);
    const asked = mine.findLast(({ message }) => message.size && message.workstream === workstream)?.message.place;
    if ((asked ?? defaultPlace(key)) !== 'local' && body.isHere !== true) {
      throw new HttpError(409, `${asked ? 'he asked for this ticket in Linear' : 'Tickets is not set to On this Mac for this repository'}, so nothing was made. When his own words since then ask for a ticket on this Mac, or name no place while Tickets is set to On this Mac, add --here`);
    }
    const creates = createsOf(dir, String(workstream));
    if (creates.length && body.isNotInLinear !== true) {
      throw new HttpError(409, `${creates.map((create) => mayBeInLinear(dir, create)).join('\n')}\nNothing was made. Only when Linear has no ticket of this idea and he then said that he wants it on this Mac, add --not-in-linear`);
    }
    if (typeof text === 'string' && text.length > MAX_TEXT) throw new HttpError(400, `the text has more than ${MAX_TEXT.toLocaleString('en')} characters, so nothing was made`);
    const threadOf = ({ thread, unlinked }: Message) => thread ?? unlinked;
    // The buttons send the words of the idea again. The same words with a thread can be about another one.
    const own = mine.filter(({ message }, i) => threadOf(message) || mine.findIndex((m) => m.message.text === message.text) === i);
    ticket = makeTicket(key, {
      title, text, from: ideaOf(dir, String(workstream)),
      words: own.map(({ at, message }) => [minute(at), message.text, threadOf(message)?.url].filter(Boolean).join('\n')).join('\n\n'),
      attachments: own.flatMap(({ message }) => message.attachments ?? []),
    });
  }
  recordPane(dir, agentPane);
  recordFirstWrite(dir, agentPane?.id, callerOf(body));
  tellOfTickets(site, key);
  return { number: ticket.number, state: ticket.state, title: ticket.title, file: ticket.file };
};

/** Stores what the EA writes in a conversation. */
const writeEntry = async (site: Site, req: Request['req']) => {
  const body = await readJsonBody(req);
  const { id, dir, current } = deskOf(body);
  const agentPane = parseAgentPane(body.agentPane);
  const handled = parseHandled(dir, body.handled);
  const { ids } = conversationsIn(dir, current.brief);
  const entry = parseEntry(body, {
    known: (ws) => ids.has(ws),
    onBrief: (ws) => current.brief.workstreams.some((w) => w.id === ws),
  });
  appendEntry(dir, entry);
  recordPane(dir, agentPane);
  recordFirstWrite(dir, agentPane?.id, callerOf(body));
  for (const n of handled) markHandled(dir, n);
  site.tabs.send(id, { kind: 'conversation' });
  // A fold can move the card that a Slack thread leads to.
  if (entry.kind === 'fold') site.tabs.linksChanged();
  if (entry.kind === 'message') notifyOfReply(site.tabs, id, dir, current.brief, entry.workstream);
  followPosted(site, id, dir, handled);
};

const attach = async (dir: string, req: Request['req'], q: URLSearchParams, at: string) => {
  const forMessage = q.get('message') === '1';
  const isOverall = q.get('overall') === '1';
  const key = q.get('key');
  const briefParam = q.get('brief');
  const target = () => {
    const current = currentBrief(dir);
    if (!current) throw new HttpError(404, 'this desk has no brief');
    if (forMessage) return { briefNumber: current.n, slot: null };
    if (isOverall) return { briefNumber: current.n, slot: '' };
    const brief = briefFor(dir, { brief: Number(briefParam) });
    const item = key ? answerable(brief).get(key) : undefined;
    if (!key || !item) throw new HttpError(404, `no item ${String(key)}`);
    if (item.kind === 'decision') throw new HttpError(400, 'settled decisions do not take attachments');
    return { briefNumber: current.n, slot: key };
  };
  target();
  const data = await readAttachmentBody(req);
  // Other requests can change the brief or desk while the body arrives, so read both again.
  const { briefNumber, slot } = target();
  const desk = readDesk(dir);
  const attachment = storeAttachment(dir, {
    prefix: `b${briefNumber}`,
    number: desk.nextAttachment ?? 1,
    name: q.get('name'),
    contentType: req.headers['content-type'],
    data,
  });
  writeDesk(dir, withUpload(desk, slot, attachment));
  return attachmentView(attachment, at);
};

/** Tells the open pages of the desk what Submit now sends. `page` lets the one that saved it skip that. */
const announceDraft = (tabs: Tabs, id: string, { page }: Record<string, unknown>) =>
  tabs.send(id, { kind: 'draft', page });

/** Stores what the user answered as a submission. A page that did not get the reply sends the same `key` again. */
const submit = (dir: string, body: Record<string, unknown>): Submission | undefined => {
  // An older page sends none.
  return run(answers.submit(dir, body, body.key === undefined ? undefined : parseKey(body)));
};

const view = (id: string, dir: string, site: Site, all: string | null) => {
  const { base, htmlHref, related, addressOf } = site;
  const current = currentBrief(dir);
  if (!current) throw new HttpError(404, 'this desk has no brief');
  const at = `${base}${MOUNT}${id}/api/`;
  const desk = readDesk(dir);
  const { counts, unreadable } = pastCounts(dir, desk);
  // Before the conversations: a `wait` that takes a message in between then leaves the page asking for its new state.
  const unread = unreadIn(dir);
  const { of, offBrief, saved, questions, folded, ticketWork, threadLinks, unreadable: lostLines } = conversationsIn(dir, current.brief, all);
  const history = historyOf(dir, numbered(join(dir, 'briefs')));
  const shownLine = <T extends Line | Kept>(line: T) =>
    line.attachments ? { ...line, attachments: line.attachments.map((a) => attachmentView(a, at)) } : line;
  const threadsOf = (workstream: string) => {
    const threads = threadLinks.filter((link) => link.workstream === workstream).map(({ id, url }) => ({ id, url }));
    return threads.length ? { threads } : {};
  };
  const shownLines = ({ lines, earlier }: ReturnType<typeof of>) => ({ lines: lines.map(shownLine), earlier });
  const shown = (of: Workstream | Item['item']) =>
    figuresOf(of).map((c) => show(c, (name) => `${at}picture?${new URLSearchParams({ name })}`, (name) => htmlHref(id, name)));
  // Keyed "workstream/item", and "workstream" for its own.
  const contexts = current.brief.workstreams.flatMap((ws) => [
    [ws.id, shown(ws)],
    ...itemsOf(ws).map(({ item }) => [`${ws.id}/${item.id}`, shown(item)]),
  ]);
  const agentPane = desks()[id]?.agentPane;
  const ofWorkstream = (path: string, ws: { id: string }) => `${at}${path}?${new URLSearchParams({ workstream: ws.id })}`;
  const post = (path: string) => ({ href: at + path, method: 'POST' as const });
  const { tenant } = desks()[id] ?? {};
  const ticketLinks = ticketsLink(tenant, at);
  // An older server drops the kinds of answer it does not know, so the page offers each only when it finds its link.
  const links: Links = {
    draft: post('draft'), edit: post('draft'), explain: post('draft'), veto: post('draft'),
    attach: post('attach'), note: post('note'), submit: post('submit'), message: post('message'), ask: post('message'),
    dismiss: post('dismiss'), unlink: post('unlink'), parallel: post('parallel'), star: post('star'), later: post('later'),
    ea: { href: `${at}ea`, method: 'GET' }, start: post('start'),
    ...(agentPane && { focus: post('focus') }),
    ...ticketLinks,
    ...(tenant && enabled(tenantKey(tenant)) && current.brief.workstreams.some(ws => urls(ws).length) && { pulls: { href: at + 'pulls', method: 'GET' } }),
    // A page from before the choice shows its button by this link, and names no place.
    ...(tenant && defaultPlace(tenantKey(tenant)) && { makeTicket: post('message') }),
  };
  const after = unfinishedNeeds(current.brief);
  const terminals = current.brief.workstreams.flatMap((ws) => ws.sessions.map((s) => s.terminal));
  const items = answerable(current.brief);
  const drafts = Object.fromEntries(Object.entries(desk.drafts).map(([k, v]) => [k, answerView(v, at, items.get(k)?.kind)]));
  const sent = Object.fromEntries(Object.entries(desk.sent).map(([k, v]) => [k, answerView(v, at, items.get(k)?.kind)]));
  const overallAttachments = attachmentsFor(desk, '', desk.notes).map((a) => attachmentView(a, at));
  return {
    n: current.n,
    newsIn: newsIn.get(id),
    ...current.brief,
    notes: desk.notes,
    ...(overallAttachments.length && { attachments: overallAttachments }),
    drafts,
    sent,
    undone: desk.undone,
    ...(desk.kept?.length && { kept: desk.kept.map(shownLine) }),
    submitKeys: submitKeys(dir),
    parallel: parallelOf(dir),
    starred: starsOf(dir),
    later: [...laterOf(dir, items)],
    ...(agentPane && { agentPane: { ...agentPane, ...addressOf(agentPane.id) } }),
    contexts: Object.fromEntries(contexts),
    workstreams: current.brief.workstreams.map(({ handoff, ...ws }) => {
      const count = counts.get(ws.id) ?? 0;
      return {
        ...ws,
        report: report(ws),
        sessions: ws.sessions.map((s) => ({ ...s, ...addressOf(s.terminal) })),
        ...(handoff && { handoff: { path: handoff, href: ofWorkstream('handoff', ws) } }),
        ...((count > 0 || unreadable > 0) && {
          past: { count, ...(unreadable > 0 && { unreadable }), href: ofWorkstream('past', ws) },
        }),
        tasks: ws.tasks.map((t) => {
          const track = t.state === 'doing' && history.tasks.get(t.id);
          return { ...t, after: after(t), ...(track && { inWork: { since: track.since, changed: track.changed } }) };
        }),
        conversation: shownLines(of(ws.id)),
        ...threadsOf(ws.id),
        sources: ws.sources.map((s) => ({
          ...s,
          href: 'url' in s ? s.url : `${at}source?${new URLSearchParams({ path: s.path })}`,
        })),
      };
    }),
    offBrief: offBrief.map((card) => ({ ...card, conversation: shownLines(card.conversation), ...threadsOf(card.id) })),
    saved: saved.map((idea) => ({ ...shownLine(idea), words: idea.words.map(shownLine) })),
    questions: questions.map((question) => ({ ...question, lines: question.lines.map(shownLine) })),
    folded,
    ticketWork,
    ...ticketPlaces(tenant),
    ...(lostLines && { lostLines }),
    maxMessage: MAX_TEXT,
    now: Date.now(),
    links,
    unread,
    oldest: oldestIn(dir),
    related: Object.fromEntries(terminals.map((t) => [t, related(t)])),
  };
};

const sendSource = (res: ServerResponse, dir: string, query: URLSearchParams) => {
  const path = query.get('path');
  const listed = currentBrief(dir)?.brief.workstreams.some((ws) =>
    ws.sources.some((s) => 'path' in s && s.path === path)
  );
  if (!path || !listed) throw new HttpError(404, 'no such file');
  let bytes: Buffer;
  try {
    bytes = readRegularFile(path);
  } catch {
    throw new HttpError(404, 'no such file');
  }
  sendText(res, 200, bytes, { 'cache-control': 'no-store' });
};

const handoffOf = (dir: string, workstream: string | null) =>
  currentBrief(dir)?.brief.workstreams.find((ws) => ws.id === workstream)?.handoff;

/** What the routes of a desk know of it. `at` is where its API is. */
type OnDesk = { id: string; at: string; tenant?: string; dir: string };
/** The same for the page of a tenant without a desk. */
type OnNewDesk = { id: string; at: string; tenant: string };
type OnEither = Omit<OnDesk, 'dir'> & { dir?: string };
type Env<Variables extends object> = PageEnv & { Variables: Variables };

const onDesk = sent<OnDesk>;
const onNewDesk = sent<OnNewDesk>;
const onEither = sent<OnEither>;

const sendPage = (res: ServerResponse) => sendAsset(res, 'html', builtPage('ea/desk/index.html'));
const noSuchDesk = sent(({ res }) => sendText(res, 404, 'no such desk'));
/** The id as the address has it, because Hono decodes a parameter. */
const idIn = ({ path }: Request) => path.split('/', 1)[0];

const ticketRoutes = new Hono<Env<OnEither>>()
  .get('/api/tickets', onEither(({ res, site }, { tenant, id, at, dir }) => sendTickets(res, site, tenant, id, at, { linked: dir ? ticketsIn(dir) : undefined })))
  .post('/api/tickets/refresh', onEither(({ res, site }, { tenant, id, at, dir }) =>
    sendTickets(res, site, tenant, id, at, { refresh: true, linked: dir ? ticketsIn(dir) : undefined })))
  .get('/api/ticket', onEither(({ res, query }, { tenant }) => sendTicket(res, tenant, query.get('number'))))
  .post('/api/close-ticket', pageOnly('close a ticket for the user'), onEither(({ req, res, site }, { tenant, at }) => closeTicket(site, req, res, tenant, at)))
  .get('/api/closing', onEither(({ res, query }, { tenant, at }) => sendClosing(res, tenant, query.get('number'), at)));

/** The page of a tenant that has no brief yet. Its first message makes the desk. */
const newDeskRoutes = new Hono<Env<OnNewDesk>>()
  .use(async (c, next) => {
    const { site } = c.env;
    const id = idIn(c.env);
    const tenant = site.tenants().find((t) => tenantKey(t) === id.slice(NEW_DESK.length));
    if (!tenant || !canBegin(tenant)) return noSuchDesk(c);
    c.set('id', id);
    c.set('tenant', tenant);
    c.set('at', `${site.root}${tenantPath(tenant)}${MOUNT}${id}/api/`);
    await next();
  })
  .get('/', onNewDesk(({ res, site }, { tenant }) => {
    const moved = movedTo(site, tenant);
    if (!moved) return sendPage(res);
    res.writeHead(302, { location: moved, 'cache-control': 'no-store' });
    res.end();
  }))
  .get('/events', onNewDesk(({ req, res, site }, { id }) => site.tabs.open(req, res, id)))
  .get('/api/view', onNewDesk(({ res, site }, { tenant, at }) => {
    const moved = movedTo(site, tenant);
    sendJson(res, moved ? { moved } : {
      n: 0, title: nameOfKey(tenantKey(tenant)), summary: 'There is no brief for this repository yet. Your first message makes one.',
      workstreams: [], notes: '', drafts: {}, sent: {}, undone: {}, contexts: {}, offBrief: [], saved: [], folded: {},
      maxMessage: MAX_TEXT, now: Date.now(), unread: null, related: {},
      ...ticketPlaces(tenant),
      links: { message: { href: `${at}message`, method: 'POST' }, ask: { href: `${at}message`, method: 'POST' }, ...ticketsLink(tenant, at) } satisfies Links,
    });
  }))
  .route('/', ticketRoutes)
  .post('/api/message', onNewDesk(async ({ req, res, site }, { id, tenant }) => {
    const body = await readJsonBody(req);
    noteMode(res, body);
    parseKey(body);
    const { n, workstream } = sendToTenant(site, req, tenant, { ...body, workstream: undefined, attachments: undefined },
      { ticket: (number) => findTicket(site, tenant, id, number), linksPasted: fromPage(req) });
    sendJson(res, { n, workstream });
  }))
  .all('*', notFound);

type PullTabs = Pick<Tabs, 'send'>;
function watchPulls(tabs: PullTabs, id: string, dir: string, tenant: string, opening = false) {
  const cards = (safeCurrentBrief(dir)?.brief.workstreams ?? []).map(ws => ({ ws, links: urls(ws) })).filter(c => c.links.length);
  if (!cards.length) return cards;
  const notify = () => {
    tabs.send(id, { kind: 'pulls' });
    try {
      recordChecks(dir, tenant);
    } catch {
      console.error('Cannot save pull check news');
    }
  };
  for (const { ws, links } of cards) {
    for (const link of links) {
      const refresh = ws.status === 'done' && pulls.get(link)?.pull?.state === 'OPEN';
      pulls.ask([link], notify, opening || refresh);
    }
  }
  setTimeout(() => void pulls.flush(), 100).unref();
  return cards;
}

export function waitingForChecks(tabs: PullTabs) {
  const newest = new Set<string>();
  for (const { id, dir, tenant } of shownDesks(null).reverse()) {
    if (!tenant || newest.has(tenant)) continue;
    newest.add(tenant);
    if (!enabled(tenantKey(tenant))) continue;
    try {
      if (liveWaiters(dir).length) watchPulls(tabs, id, dir, tenant);
    } catch {
      console.error('Cannot look for a waiting EA');
    }
  }
}

/** The tasks in work that wait on nobody, each after its card. While the brief names an agent in a terminal of its own, nobody can tell whether it works on one. */
function tasksAtWork(dir: string, brief: Brief): string[] {
  const open = brief.workstreams.filter((ws) => ws.status !== 'done');
  if (open.some((ws) => ws.sessions.length)) return [];
  const [desk, later] = [readDesk(dir), laterOf(dir, answerable(brief))];
  return open.filter((ws) => ws.status !== 'waiting-on-you' && !waitingIn(ws, desk, later))
    .flatMap((ws) => ws.tasks.filter((t) => t.state === 'doing' && !t.waitsOn).map((t) => `${ws.id}/${t.id}`));
}

/** The newest desk of each repository that has the watch on. The others lose what was noticed there. */
export function watchedDesks(): WatchedDesk[] {
  const on = new Set(newestDesks().filter(({ tenant }) => tenant && enabled(tenantKey(tenant))).map(({ id }) => id));
  return shownDesks(null).flatMap(({ id, dir, tenant }) => unlessDamaged(dir, () => {
    if (!tenant || !on.has(id)) {
      recordQuiet(dir, [], Date.now());
      return [];
    }
    const { brief } = currentBrief(dir)!;
    const tasks = tasksAtWork(dir, brief);
    const card = tasks[0]?.split('/')[0] ?? brief.workstreams[0]?.id ?? '';
    return [{ id, dir, tenant, title: brief.title, path: deskHref('', id, tenant), card, tasks }];
  }) ?? []);
}

const deskRoutes = new Hono<Env<OnDesk>>()
  .use(async (c, next) => {
    const id = idIn(c.env);
    const desk = desks()[id];
    if (!desk?.dir) return noSuchDesk(c);
    c.set('id', id);
    c.set('dir', desk.dir);
    c.set('tenant', desk.tenant);
    c.set('at', `${c.env.site.base}${MOUNT}${id}/api/`);
    await next();
  })
  .get('/', sent(({ res }) => sendPage(res)))
  .get('/events', onDesk(({ req, res, site }, { id }) => site.tabs.open(req, res, id)))
  .get('/api/view', onDesk(({ res, query, site }, { id, dir }) => sendJson(res, view(id, dir, site, query.get('all')))))
  .route('/', ticketRoutes)
  .get('/api/pulls', onDesk(({ res, site, query, tenant: key }, { id, dir, tenant }) => {
    if (!tenant || key !== tenantKey(tenant) || !enabled(key)) return sendJson(res, []);
    const cards = watchPulls(site.tabs, id, dir, tenant, query.has('open'));
    const doneAt = cards.some(({ ws }) => ws.status === 'done') ? historyOf(dir, numbered(join(dir, 'briefs'))).doneAt : undefined;
    const now = Date.now();
    sendJson(res, cards.map(({ ws, links }) => [ws.id, lines(links, ws.status === 'done', now, doneAt?.get(ws.id))]));
  }))
  .get('/api/unread', onDesk(({ res }, { dir }) => sendJson(res, unreadIn(dir))))
  .get('/api/source', onDesk(({ res, query }, { dir }) => sendSource(res, dir, query)))
  .get('/api/handoff', onDesk(({ res, query }, { dir }) => sendHandoff(res, handoffOf(dir, query.get('workstream')))))
  .get('/api/past', onDesk(({ res, query }, { dir, at }) => sendJson(res, pastOf(dir, query.get('workstream') ?? '', at))))
  .get('/api/file', onDesk(({ req, res, query }, { dir }) => sendAttachmentIn(req, res, join(dir, 'attachments'), query.get('path') ?? '')))
  .get('/api/picture', onDesk(({ req, res, query }, { dir }) => sendPicture(req, res, dir, query.get('name'))))
  .post('/api/attach', onDesk(async ({ req, res, query }, { dir, at }) => sendJson(res, await attach(dir, req, query, at))))
  .post('/api/draft', onDesk(async ({ req, res, site: { tabs } }, { id, dir, at }) => {
    const body = await readJsonBody(req);
    const before = waitingOn(dir);
    const reply = keep(dir, draftSaved(dir, body, at));
    announceDraft(tabs, id, body);
    if (waitingOn(dir) !== before) tabs.linksChanged();
    sendJson(res, { ok: true, ...reply });
  }))
  .post('/api/dismiss', onDesk(async ({ req, res, site }, { id, dir }) => {
    dismiss(dir, await readJsonBody(req));
    announceDraft(site.tabs, id, {});
    sendJson(res, { ok: true });
  }))
  .post('/api/parallel', pageOnly('set this'), onDesk(async ({ req, res, site }, { id, dir }) => {
    setParallel(dir, parseOn(await readJsonBody(req)));
    announceDraft(site.tabs, id, {});
    sendJson(res, { ok: true });
  }))
  .post('/api/star', pageOnly('set this'), onDesk(async ({ req, res, site }, { id, dir }) => {
    const body = await readJsonBody(req);
    const { workstream } = body;
    const on = parseOn(body);
    const { brief } = currentBrief(dir)!;
    if (typeof workstream !== 'string' || !conversationsIn(dir, brief).ids.has(workstream)) throw new HttpError(404, 'this desk has no such workstream');
    setStar(dir, workstream, on);
    announceDraft(site.tabs, id, {});
    sendJson(res, { ok: true });
  }))
  .post('/api/later', pageOnly('set this'), onDesk(async ({ req, res, site: { tabs } }, { id, dir }) => {
    const body = await readJsonBody(req);
    const { key } = body;
    const item = answerable(briefFor(dir, body)).get(String(key));
    if (typeof key !== 'string' || !item || item.kind === 'decision') throw new HttpError(404, `no item ${String(key)}`);
    if (!parseOn(body)) takeBack(dir, [key]);
    // An approval that he sent would stay in force under Later, and an answer of another device would be out of sight.
    else if (isUnanswered(item.kind, key, readDesk(dir))) setLater(dir, key, item);
    else throw new HttpError(409, 'this item has an answer');
    announceDraft(tabs, id, {});
    tabs.linksChanged();
    sendJson(res, { ok: true });
  }))
  .post('/api/note', onDesk(async ({ req, res, site }, { id, dir, at }) => {
    const body = await readJsonBody(req);
    const reply = keep(dir, noteSaved(dir, body, at));
    announceDraft(site.tabs, id, body);
    sendJson(res, { ok: true, ...reply });
  }))
  .post('/api/message', onDesk(async ({ req, res, site }, { id, dir }) => {
    const body = await readJsonBody(req);
    noteMode(res, body);
    const { tenant } = desks()[id];
    const message = sendMessage(dir, body, { ticket: (number) => findTicket(site, tenant, id, number), tenant, linksPasted: fromPage(req) });
    site.tabs.send(id, { kind: 'conversation' });
    site.tabs.linksChanged();
    startFor(id, req, body);
    sendJson(res, message);
  }))
  .post('/api/unlink', pageOnly('take a link back'), onDesk(async ({ req, res, site: { tabs } }, { id, dir }) => {
    if (unlinkThread(dir, await readJsonBody(req))) {
      tabs.send(id, { kind: 'conversation' });
      tabs.linksChanged();
      // An EA on a desk that was left would take up its old tasks again.
      if (newestDesks().some((desk) => desk.id === id)) startFor(id, req);
    }
    sendJson(res, { ok: true });
  }))
  .get('/api/ea', onDesk(async ({ res }, { id, dir, at }) => sendJson(res, await withMemory(id, dir, at, await launcher.look(id)))))
  .post('/api/start', pageOnly('start an EA'), onDesk(async ({ res }, { id, dir, at }) =>
    sendJson(res, await withMemory(id, dir, at, await launcher.start(id)))))
  .post('/api/close-old', pageOnly('close a session'), onDesk(async ({ res, query }, { id, dir, at }) => {
    await launcher.closeOld(id, Number(query.get('handover')));
    sendJson(res, await withMemory(id, dir, at, await launcher.look(id)));
  }))
  .post('/api/focus', onDesk(async ({ res }, { id }) => {
    const pane = desks()[id]?.agentPane;
    if (!pane) throw new HttpError(404, 'this desk has no agent pane');
    sendJson(res, { result: await focusPane(pane) });
  }))
  .post('/api/submit', onDesk(async ({ req, res, site: { tabs } }, { id, dir }) => {
    const submission = submit(dir, await readJsonBody(req));
    if (submission) noteSubmission(res, submission);
    tabs.send(id, { kind: 'submitted' });
    tabs.linksChanged();
    startFor(id, req);
    sendJson(res, { ok: true });
  }))
  .all('*', notFound);

const routes = new Hono<PageEnv>()
  // The page repeats what fails with 500 as if the server were gone, and shows the words of a refusal.
  .onError((err) => { throw err instanceof DamagedFile ? new HttpError(409, err.message) : err; })
  // Without the list every desk looks gone, so each request on one says what is wrong instead.
  .use(async (_, next) => {
    desks();
    await next();
  })
  .post('/api/push', sent(async ({ req, res, site }) => sendJson(res, { ok: true, ...await push(site.tabs, req) })))
  .post('/api/entry', sent(async ({ req, res, site }) => {
    await writeEntry(site, req);
    sendJson(res, { ok: true });
  }))
  .post('/api/ticket', sent(async ({ req, res, site }) => sendJson(res, await writeTicket(site, req))))
  .post('/api/close', sent(async ({ req, res }) => {
    const { dir, terminal } = await readJsonBody(req);
    await launcher.close(knownId(dir), terminal);
    sendJson(res, { ok: true });
  }))
  .post('/api/handover', sent(async ({ req, res }) => {
    const { dir, ...offer } = await readJsonBody(req);
    await launcher.offer(knownId(dir), offer);
    sendJson(res, { ok: true });
  }))
  .post('/api/close-old', pageOnly('set this'), async (c, next) => {
    setClosesOld(parseOn(await readJsonBody(c.env.req)));
    await next();
  })
  .all('/api/close-old', sent(({ res, site }) =>
    sendJson(res, { on: closesOld(), links: { choose: { href: `${site.base}${MOUNT}api/close-old`, method: 'POST' } } satisfies Links })))
  .use(refuseHead)
  .get('/api/waits', sent(({ res, tenant, site }) => {
    if (!tenant || !site.tenants().some(t => tenantKey(t) === tenant)) return sendJson(res, { links: {} });
    sendJson(res, { on: enabled(tenant), links: { choose: { href: site.base + MOUNT + 'api/waits', method: 'POST' } } });
  }))
  .post('/api/waits', pageOnly('set this'), sent(async ({ req, res, tenant, site }) => {
    if (!tenant || !site.tenants().some(t => tenantKey(t) === tenant)) throw new HttpError(404, 'no such tenant');
    const on = parseOn(await readJsonBody(req));
    choose(tenant, on);
    site.tabs.linksChanged();
    sendJson(res, { on, links: { choose: { href: site.base + MOUNT + 'api/waits', method: 'POST' } } });
  }))
  .get('/', sent(({ res, tenant, site }) => {
    const newest = shownDesks(tenant).at(-1);
    res.writeHead(302, { location: `${site.base}${MOUNT}${newest?.id ?? NEW_DESK + tenant}/`, 'cache-control': 'no-store' });
    res.end();
  }))
  .all('/:id', noSuchDesk)
  .route(`/:id{${NEW_DESK}[^/]*}/`, newDeskRoutes)
  .route('/:id/', deskRoutes)
  .all('*', noSuchDesk);

export const eaPage: Page = {
  name: 'Briefs',
  mount: MOUNT,
  localOnly: ['api/push', 'api/entry', 'api/ticket', 'api/close', 'api/handover'],
  run(tabs) {
    openTabs = tabs;
    sweepDesks();
    const watch = new Watch({ tabs, launcher });
    setInterval(() => {
      waitingForChecks(tabs);
      void watch.turn(watchedDesks());
    }, 60_000).unref();
    setInterval(() => void launcher.askQuietOnes(), quietSeconds > 0 ? Math.min(QUIET_CHECK_MS, quietSeconds * 250) : QUIET_CHECK_MS).unref();
    void tend();
  },
  waiting,
  doing,
  canBegin,
  tenants: () => shownDesks(null).flatMap((desk) => desk.tenant ?? []),
  tellLive,
  related,
  folderOf: (id) => knownDesks()[id]?.dir,
  openItems,
  ...mounted(routes),
};
