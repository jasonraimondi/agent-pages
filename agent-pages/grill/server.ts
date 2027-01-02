import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import * as Effect from 'effect/Effect';
import { Hono } from 'hono';
import { type Attachment, readAttachmentBody, storeAttachment } from '../attach.ts';
import { show } from '../excerpt.ts';
import {
  HttpError,
  readJsonBody,
  sendAsset,
  sendAttachmentIn,
  sendHandoff,
  sendJson,
} from '../http.ts';
import { focusPane, parseAgentPane } from '../hosts.ts';
import { isMedia, keepPictures, sendPicture } from '../pictures.ts';
import type { Links, OpenItem, Page, Related, Request, Site, Tabs } from '../server.ts';
import { mounted, type PageEnv, refuseHead, sent } from '../src/http/routes.ts';
import { incomingFrom, withAsked } from '../src/rounds/asked.ts';
import { type Change, questionIn, withAttachment, withDraft, withEnd, withNote, withVeto } from '../src/rounds/changes.ts';
import * as files from '../src/rounds/files.ts';
import { type Round, skipped } from '../src/rounds/round.ts';
import { changeSession, changeSessions, groupOf, GROUPS, readSessions as savedSessions, type Session } from '../src/rounds/sessions.ts';
import type { End, Status } from '../src/rounds/stages.ts';
import { noteRound, noteVeto } from '../src/telemetry/counting.ts';
import { builtPage, dirId as sessionId } from '../store.ts';
import { requireOwner, shows, tenantKey, tenantOf, tenantPath } from '../tenant.ts';
import { shellQuote, type Unread, unreadAnswers } from '../unread.ts';

export { roundWarnings } from '../src/rounds/asked.ts';
export { hasRound } from '../src/rounds/files.ts';
export { answersOf, notSubmittedIn, type Round, roundLog } from '../src/rounds/round.ts';
export type { Session } from '../src/rounds/sessions.ts';
export { sessionId };

const run = Effect.runSync;

/** The open grill pages that list a session. */
const channelOf = ({ tenant }: Pick<Session, 'tenant'>) => `grill:${tenantKey(tenant)}`;

export const readSessions = (): Session[] => run(savedSessions);

let loggedDamage = '';

/** The sessions for what every page asks and for the start of the server, which must go on without the list. */
function knownSessions(): Session[] {
  try {
    return readSessions();
  } catch (err) {
    const { message } = err as Error;
    if (message !== loggedDamage) console.error(`grill: ${message}`);
    loggedDamage = message;
    return [];
  }
}

/** Gives each session from an older version the tenant of the folder its agent ran in, if the folder is still there. */
export function adoptSessions(): void {
  const orphan = (s: Session) => !s.tenant && existsSync(s.cwd);
  if (!knownSessions().some(orphan)) return;
  run(changeSessions((all) => all.map((s) => (orphan(s) ? { ...s, tenant: tenantOf(s.cwd) } : s))));
}

export const latestRound = (dir: string): Round | null => run(files.latestRound(dir));

export const allRounds = (dir: string): Round[] => run(files.allRounds(dir));

export const readRound = (dir: string, n: number): Round => run(files.readRound(dir, n));

/** The ended rounds no `wait` has printed, the oldest first. */
export const claimableRounds = (dir: string): Round[] => run(files.claimableRounds(dir));

/** Claims the oldest of them, which only one waiter can. */
export const claimRound = (dir: string): Round | null => run(files.claimRound(dir));

const loggedRoundErrors = new Set<string>();

function safeLatestRound(dir: string): Round | null {
  try {
    return latestRound(dir);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const key = `${dir}:${message}`;
    if (!loggedRoundErrors.has(key)) {
      loggedRoundErrors.add(key);
      console.error(`grill: ignoring damaged round in ${dir}: ${message}`);
    }
    return null;
  }
}

const unansweredIn = (round: Round) => round.questions.filter(skipped).length;

const summaries = (tenant: string | null, sessions = knownSessions()) =>
  sessions.filter((s) => shows(tenant, s.tenant)).map((s) => {
    const latest = safeLatestRound(s.dir);
    const open = latest?.status === 'open';
    return {
      ...s,
      group: groupOf(s, open),
      open,
      unanswered: open ? unansweredIn(latest) : 0,
    };
  });

type Summary = ReturnType<typeof summaries>[number];

/**
 * The submitted rounds of a grill no `wait` has printed. A finished grill needs no agent to read them.
 * A round that cannot be read must not take the list of every other grill with it.
 */
function unreadIn({ dir, done, group }: Summary): Unread | null {
  if (done || group === 'done') return null;
  try {
    const unread = run(files.unreadRounds(dir)).map(({ n }) => ({ n, path: files.roundPath(dir, n) }));
    return unreadAnswers(unread, { where: 'the grill page', command: 'grill-page wait', dir });
  } catch {
    return null;
  }
}

/** Refuses to let an agent end a grill that holds answers no agent has read, or may hold them. */
function requireRead(dir: string): void {
  let unread: Round[];
  try {
    unread = run(files.unreadRounds(dir));
  } catch (err) {
    throw new HttpError(409, `${(err as Error).message}, or ask the user to move the grill to Done on the page.`);
  }
  if (unread.length) {
    throw new HttpError(409, `no agent has read round ${unread[0].n}. Read it first: grill-page wait ${shellQuote(dir)}`);
  }
}

const waiting = (tenant: string): number =>
  summaries(tenant).reduce((sum, s) => sum + s.unanswered, 0);

export const sessionHref = (root: string, s: Pick<Session, 'id' | 'tenant'>) =>
  `${root}${tenantPath(s.tenant)}#${s.id}`;

const ENDED: Record<Exclude<Status, 'open'>, string> = {
  submitted: 'answered',
  aborted: 'aborted',
  closed: 'answered in chat',
};

/** The active grills whose agent runs in a terminal, the ones that wait on the user first. */
function related(terminal: string, root: string): Related[] {
  return summaries(null)
    .filter((s) => s.agentPane?.id === terminal && s.group === 'active')
    .sort((a, b) => Number(b.open) - Number(a.open))
    .flatMap((s) => {
      const { dir, topic, open, unanswered } = s;
      const latest = safeLatestRound(dir);
      if (!latest) return [];
      const progress = latest.status === 'open'
        ? unanswered ? `open, ${unanswered} unanswered` : 'ready to submit'
        : ENDED[latest.status];
      return [{ title: topic, href: sessionHref(root, s), status: `Round ${latest.n} ${progress}`, open }];
    });
}

const openItems = (root: string): OpenItem[] =>
  summaries(null)
    .filter((s) => s.group === 'active')
    .map((s) => ({
      kind: 'Grill',
      title: s.topic,
      href: sessionHref(root, s),
      tenant: s.tenant,
      waiting: s.unanswered,
    }));

const get = (href: string) => ({ href, method: 'GET' as const });
const post = (href: string) => ({ href, method: 'POST' as const });

function sessionLinks(s: Summary, base: string): Links {
  const id = encodeURIComponent(s.id);
  return {
    self: get(`${base}api/session?id=${id}`),
    ...(s.agentPane && { focus: post(`${base}api/focus`) }),
    ...(!s.open && { move: post(`${base}api/move`) }),
    ...(s.group === 'done' && { dismiss: post(`${base}api/dismiss`) }),
    ...(s.done?.handoff && { handoff: get(`${base}api/handoff?session=${id}`) }),
  };
}

function roundLinks(round: Round, base: string): Links {
  if (round.status !== 'open') return {};
  return {
    draft: post(`${base}api/draft`),
    note: post(`${base}api/round-note`),
    veto: post(`${base}api/veto`),
    attach: post(`${base}api/attach`),
    submit: post(`${base}api/submit`),
    abort: post(`${base}api/abort`),
  };
}

const attachmentView = (session: string, a: Attachment, base: string) => ({
  ...a,
  href: `${base}api/file?${new URLSearchParams({ session, path: a.path })}`,
});

const announce = (tabs: Tabs, session: Session, message: Record<string, unknown>) => {
  tabs.send(channelOf(session), { session: session.id, ...message });
  tabs.linksChanged();
};

/** Tells the user of news in a grill, on whatever page he has open. */
const notify = (tabs: Tabs, { id, tenant, topic }: Session, title: string, body: string) =>
  tabs.notify({ id: `grill:${id}:${randomUUID()}`, title: `${topic}: ${title}`, body, tag: `grill:${id}`, path: tenantPath(tenant), parts: [id] });

const sessionById = (id: unknown): Session => {
  const session = readSessions().find((s) => s.id === id);
  if (!session) throw new HttpError(404, `no session ${String(id)}`);
  return session;
};

const close = (tabs: Tabs, body: Record<string, unknown>, end: End) => {
  const session = sessionById(body.session);
  const { id, dir } = session;
  if (end === 'submit' && run(files.isSubmittedBy(dir, body.round, body.key))) return undefined;
  const round = withEnd(run(files.roundFor(dir, body.round, end)), end, body);
  run(files.writeRound(dir, round));
  run(changeSession(id, { updated: Date.now() }));
  announce(tabs, session, { kind: round.status });
  return round;
};

const ends = (end: End) => sent(async ({ req, res, site }) => {
  const round = close(site.tabs, await readJsonBody(req), end);
  if (round && end === 'submit') noteRound(res, round);
  sendJson(res, { ok: true });
});

const push = async (tabs: Tabs, req: Request['req']) => {
  const body = await readJsonBody(req);
  if (typeof body.dir !== 'string' || !isAbsolute(body.dir)) {
    throw new HttpError(400, '"dir" must be an absolute path');
  }
  const incoming = incomingFrom(body.round);
  const agentPane = parseAgentPane(body.agentPane);
  const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
  mkdirSync(body.dir, { recursive: true });
  const dir = realpathSync(body.dir);
  const id = sessionId(dir);
  requireOwner('session', dir, readSessions().find((s) => s.id === id)?.tenant, str(body.tenant) ?? undefined);
  let asked = withAsked(latestRound(dir), incoming);
  keepPictures(dir, incoming.questions.flatMap((q) => q.context.filter(isMedia)));
  // Two servers can overlap while one replaces the other. What lost the number joins the round that has it.
  if (!run(files.writeAsked(dir, asked))) {
    asked = withAsked(latestRound(dir), incoming);
    if (!run(files.writeAsked(dir, asked))) throw new HttpError(409, `${files.roundPath(dir, asked.round.n)} is there already, and nothing may write over it`);
  }

  const known = readSessions().find((s) => s.id === id);
  const session: Session = {
    id,
    dir,
    topic: str(body.topic) ?? known?.topic ?? basename(dir),
    cwd: str(body.cwd) ?? known?.cwd ?? dir,
    repo: str(body.repo),
    branch: str(body.branch),
    tenant: known?.tenant ?? str(body.tenant) ?? undefined,
    agentPane,
    updated: Date.now(),
    done: null,
  };
  run(changeSessions((all) => [session, ...all.filter((s) => s.id !== id)]));
  announce(tabs, session, { kind: 'round', topic: session.topic });
  notify(tabs, session, 'your turn', 'New questions are waiting.');
  return { round: asked.round.n, appended: asked.appended };
};

/** Tells the open pages that there is input to show. `page` lets the one that saved it skip that. */
const announceDraft = (tabs: Tabs, session: Session, page: unknown) =>
  tabs.send(channelOf(session), { session: session.id, kind: 'draft', page });

const tellLive: Page['tellLive'] = (tabs, terminals) => {
  for (const session of knownSessions()) {
    if (!session.agentPane || !terminals.has(session.agentPane.id)) continue;
    tabs.send(channelOf(session), { session: session.id, kind: 'live' });
  }
};

/** Returns what the reply says besides `ok`: a page whose save was `late` may show what is no longer so. */
const save = async (tabs: Tabs, req: Request['req'], change: Change): Promise<{ late?: true }> => {
  const body = await readJsonBody(req);
  const session = sessionById(body.session);
  const round = run(files.roundFor(session.dir, body.round, 'save'));
  const changed = change(round, body);
  if (!changed) return { late: true };
  run(files.writeRound(session.dir, changed));
  announceDraft(tabs, session, body.page);
  if (unansweredIn(changed) !== unansweredIn(round)) tabs.linksChanged();
  return {};
};

const saves = (change: Change) => sent(async ({ req, res, site }) => sendJson(res, { ok: true, ...await save(site.tabs, req, change) }));

const attach = async (req: Request['req'], q: URLSearchParams, base: string) => {
  const target = () => {
    const session = sessionById(q.get('session'));
    const round = run(files.roundFor(session.dir, Number(q.get('round')), 'save'));
    return { session, round, question: questionIn(round, q.get('id')) };
  };
  target();
  const data = await readAttachmentBody(req);
  // Other requests can change the round while the body arrives, so read it again.
  const { session, round, question } = target();
  const k = round.questions.reduce((sum, x) => sum + x.draft.attachments.length, 0) + 1;
  const attachment = storeAttachment(session.dir, {
    prefix: `r${round.n}`,
    number: k,
    name: q.get('name'),
    contentType: req.headers['content-type'],
    data,
  });
  run(files.writeRound(session.dir, withAttachment(round, question, attachment)));
  return attachmentView(session.id, attachment, base);
};

const finish = async (tabs: Tabs, req: Request['req']) => {
  const body = await readJsonBody(req);
  const session = sessionById(body.session);
  const latest = safeLatestRound(session.dir);
  if (latest?.status === 'open') {
    throw new HttpError(409, `round ${latest.n} is still open`);
  }
  requireRead(session.dir);
  let handoff: string | null = null;
  if (body.handoff !== undefined) {
    if (typeof body.handoff !== 'string' || !isAbsolute(body.handoff)) {
      throw new HttpError(400, '"handoff" must be an absolute path');
    }
    if (!statSync(body.handoff, { throwIfNoEntry: false })?.isFile()) throw new HttpError(400, `no file ${body.handoff}`);
    handoff = body.handoff;
  }
  const at = Date.now();
  run(changeSession(session.id, { updated: at, done: { handoff, at }, group: undefined }));
  announce(tabs, session, { kind: 'done' });
  notify(tabs, session, 'grill finished', 'The handoff is ready.');
};

const move = async (tabs: Tabs, req: Request['req']) => {
  const body = await readJsonBody(req);
  const session = sessionById(body.session);
  const group = GROUPS.find((g) => g === body.group);
  if (!group) throw new HttpError(400, `"group" must be one of ${GROUPS.join(', ')}`);
  if (group === 'done' && safeLatestRound(session.dir)?.status === 'open') {
    throw new HttpError(409, 'a session with an open round stays active');
  }
  run(changeSession(session.id, { group }));
  announce(tabs, session, { kind: 'moved' });
};

const sessionView = (id: string | null, { base, htmlHref, related, addressOf }: Site) => {
  const session = summaries(null, readSessions()).find((s) => s.id === id);
  if (!session) throw new HttpError(404, `no session ${String(id)}`);
  const pictureHref = (name: string) => `${base}api/picture?${new URLSearchParams({ session: session.id, name })}`;
  const rounds = allRounds(session.dir).map(({ saves: _saves, submitKey: _key, ...round }) => ({
    ...round,
    links: roundLinks(round, base),
    settledHeading: round.questions.some((q) => q.panel.length > 0)
      ? 'Settled by the panel'
      : 'Decided without you',
    questions: round.questions.map((q) => ({
      ...q,
      context: q.context.map((c) => show(c, pictureHref, (name) => htmlHref(session.id, name))),
      draft: {
        ...q.draft,
        attachments: q.draft.attachments.map((a) => attachmentView(session.id, a, base)),
      },
    })),
  }));
  return {
    ...session,
    ...(session.agentPane && { agentPane: { ...session.agentPane, ...addressOf(session.agentPane.id) } }),
    links: sessionLinks(session, base),
    related: related(session.agentPane?.id),
    rounds,
  };
};

const routes = new Hono<PageEnv>()
  .use(refuseHead)
  .get('/', sent(({ res }) => sendAsset(res, 'html', builtPage('index.html'))))
  .get('/events', sent(({ req, res, tenant, site }) => site.tabs.open(req, res, `grill:${tenant}`)))
  .get('/api/sessions', sent(({ res, tenant, site: { base } }) =>
    sendJson(res, summaries(tenant, readSessions()).map((s) => ({
      ...s,
      unread: unreadIn(s),
      links: sessionLinks(s, base),
    })))))
  .get('/api/session', sent(({ res, query, site }) => sendJson(res, sessionView(query.get('id'), site))))
  .get('/api/file', sent(({ req, res, query }) =>
    sendAttachmentIn(req, res, join(sessionById(query.get('session')).dir, 'attachments'), query.get('path') ?? '')))
  .get('/api/picture', sent(({ req, res, query }) =>
    sendPicture(req, res, sessionById(query.get('session')).dir, query.get('name'))))
  .get('/api/handoff', sent(({ res, query }) => sendHandoff(res, sessionById(query.get('session')).done?.handoff)))
  .post('/api/push', sent(async ({ req, res, site }) => sendJson(res, await push(site.tabs, req))))
  .post('/api/draft', saves(withDraft))
  .post('/api/round-note', saves(withNote))
  .post('/api/veto', sent(async ({ req, res, site }) => sendJson(res, { ok: true, ...await save(site.tabs, req, (round, body) => {
    const changed = withVeto(round, body);
    noteVeto(res, round, changed);
    return changed;
  }) })))
  .post('/api/attach', sent(async ({ req, res, query, site }) => sendJson(res, await attach(req, query, site.base))))
  .post('/api/submit', ends('submit'))
  .post('/api/abort', ends('abort'))
  .post('/api/close', ends('close'))
  .post('/api/done', sent(async ({ req, res, site }) => {
    await finish(site.tabs, req);
    sendJson(res, { ok: true });
  }))
  .post('/api/move', sent(async ({ req, res, site }) => {
    await move(site.tabs, req);
    sendJson(res, { ok: true });
  }))
  .post('/api/focus', sent(async ({ req, res }) => {
    const session = sessionById((await readJsonBody(req)).session);
    if (!session.agentPane) throw new HttpError(404, 'this session has no agent pane');
    sendJson(res, { result: await focusPane(session.agentPane) });
  }))
  .post('/api/dismiss', sent(async ({ req, res, site }) => {
    const session = sessionById((await readJsonBody(req)).session);
    if (groupOf(session, safeLatestRound(session.dir)?.status === 'open') !== 'done') {
      throw new HttpError(409, 'only a done session can be removed');
    }
    run(changeSessions((all) => all.filter((s) => s.id !== session.id)));
    announce(site.tabs, session, { kind: 'dismissed' });
    sendJson(res, { ok: true });
  }));

export const grillPage: Page = {
  name: 'Grills',
  mount: '',
  localOnly: ['api/push', 'api/done', 'api/close'],
  waiting,
  tenants: () => knownSessions().flatMap((s) => s.tenant ?? []),
  tellLive,
  related,
  folderOf: (id) => knownSessions().find((s) => s.id === id)?.dir,
  openItems,
  ...mounted(routes),
};
