// The page that lists who waits on the user in Slack, the same in each tenant that has it on. It keeps the list in memory and only there.
import { join } from 'node:path';
import { holdsThread, type Repository, repositoriesOf, sendThread, type ThreadCard, threadCards, unreadableRepositories } from '../ea/server.ts';
import { fromPage, HttpError, InputError, isRecord, readJsonBody, sendAsset, sendJson, sendText } from '../http.ts';
import type { Links, Page, Tabs } from '../server.ts';
import { builtPage, home, readJson, readSaved, writeJson } from '../store.ts';
import { tenantKey, tenantName } from '../tenant.ts';
import { SlackApp } from './api.ts';
import { Fault, type FaultKind, KeyFault, type Look, look, lookWithApp, type Problem } from './reader.ts';
import { threadRef, type ThreadRef } from './thread.ts';

const MOUNT = 'slack/';
const CHANNEL = 'slack';
const CHECK_EVERY_MS = 10_000;
/** Each look with the app makes four searches, and Slack allows ten in a minute. */
const APP_EVERY_MS = 60_000;
/** A page hears of the end of a look, unless its connection was lost at that moment. */
const ASK_AGAIN_MS = 10_000;
const WATCH_EVERY_MS = 10_000;

type Choice = { on: boolean };

const choicesPath = () => join(home(), 'slack.json');

/** The choice of each tenant. The one for all of them, which an older version saved as `on`, names no tenant, so it turns none on. */
function readChoices(saved = readJson(choicesPath())): Record<string, Choice> {
  if (!isRecord(saved)) return {};
  return Object.fromEntries(Object.entries(saved).flatMap(([key, choice]) => (isRecord(choice) ? [[key, { on: choice.on === true }]] : [])));
}

const READERS = ['connector', 'app'] as const;
/** What reads Slack: Claude through its own connector, or the server with the user's own app. */
export type Reader = (typeof READERS)[number];
const isReader = (value: unknown): value is Reader => READERS.includes(value as Reader);

/** One choice for all tenants, because they share the list. */
const readerPath = () => join(home(), 'slack-reader.json');

function chosenReader(): Reader {
  const saved = readJson(readerPath());
  return isRecord(saved) && isReader(saved.reader) ? saved.reader : 'connector';
}

/** A look, and what read Slack for it. */
export type Seen = Look & { by: Reader };

type View = { on: false } | {
  on: true;
  isLooking: boolean;
  /** The last good look, which stays when a later one fails. */
  seen: Seen | null;
  /** Why the last look has no list, if what reads Slack now made it. One of the app is an object. */
  problem: FaultKind | Problem | null;
  reader: Reader;
  now: number;
  canCheck: boolean;
  askAgainIn: number | undefined;
};

/**
 * The threads that wait on the user, one list for every tenant that he turned it on for. It looks only when he asks, once
 * at a time, and `tell` runs when `view()` has news.
 */
export class Inbox {
  #tell: () => void;
  #tenants: () => string[];
  #running: AbortController | null = null;
  #askedAt = 0;
  /** When the app last began to search. */
  #searchedAt = 0;
  #seen: Seen | null = null;
  #problem: { by: Reader; of: FaultKind | Problem } | null = null;
  /** The user id that Slack proved, for a week without a message of his own. */
  #me: string | null = null;
  #watch: NodeJS.Timeout | undefined;
  #app: SlackApp;

  /** `tenants` gives those that the pages list now. */
  constructor(tell: () => void, tenants: () => string[], app = new SlackApp()) {
    this.#tell = tell;
    this.#tenants = tenants;
    this.#app = app;
  }

  /** The keys of the tenants that have it on. One that the pages no longer list does not count, because the user could not turn it off there. */
  #tenantsOn(): string[] {
    const choices = readChoices();
    return this.#tenants().map(tenantKey).filter((key) => choices[key]?.on);
  }

  isOn = (key: string) => this.#tenantsOn().includes(key);

  view(key: string): View {
    if (!this.isOn(key)) return { on: false };
    const now = Date.now();
    const isLooking = this.#running !== null;
    const reader = chosenReader();
    // The clock can be set back, so that the last look lies ahead.
    const left = (every: number, at: number) => every - Math.abs(now - at);
    const ofApp = reader === 'app' ? [left(APP_EVERY_MS, this.#searchedAt), this.#app.pausedUntil - now] : [];
    const wait = Math.max(left(CHECK_EVERY_MS, this.#askedAt), ...ofApp, 0);
    return {
      on: true, isLooking, seen: this.#seen, problem: this.#problem?.by === reader ? this.#problem.of : null, reader, now,
      canCheck: !isLooking && wait === 0,
      askAgainIn: isLooking ? ASK_AGAIN_MS : wait || undefined,
    };
  }

  /** Turns it on or off for one tenant. The last one that turns it off ends a look and forgets the list. */
  choose(key: string, on: boolean): void {
    // The last one can have left the pages just now, and its list is not for the one that turns it on next.
    this.#forgetIfOff();
    writeJson(choicesPath(), { ...readChoices(readSaved(choicesPath(), isRecord)), [key]: { on } satisfies Choice }, 0o600);
    this.#forgetIfOff();
    this.#tell();
  }

  chooseReader(reader: Reader): void {
    writeJson(readerPath(), { reader }, 0o600);
    this.#tell();
  }

  /** Begins a look, unless one runs or began just now. */
  check(key: string): void {
    const view = this.view(key);
    if (view.on && view.canCheck) void this.#look();
  }

  #forgetIfOff(): void {
    if (!this.#tenantsOn().length) this.stop();
  }

  /** Nothing tells the server or the open tabs that a tenant left the pages, so this looks for it until there is nothing to forget. */
  #watchTenants(): void {
    const tenantsOn = () => this.#tenantsOn().sort().join();
    let before = tenantsOn();
    clearInterval(this.#watch);
    this.#watch = setInterval(() => {
      const now = tenantsOn();
      if (now === before) return;
      before = now;
      this.#forgetIfOff();
      this.#tell();
    }, WATCH_EVERY_MS).unref();
  }

  /** Ends a look and forgets everything, the key too. */
  stop(): void {
    this.#app.stop();
    clearInterval(this.#watch);
    this.#running?.abort();
    this.#running = null;
    this.#seen = null;
    this.#problem = null;
    this.#me = null;
    this.#askedAt = 0;
  }

  async #look(): Promise<void> {
    const running = new AbortController();
    this.#running = running;
    this.#askedAt = Date.now();
    this.#watchTenants();
    this.#tell();
    const began = performance.now();
    const by = chosenReader();
    const result = await this.#read(by, running.signal).catch((err: Fault | KeyFault) => err);
    if (this.#running !== running) return;
    this.#running = null;
    if (result instanceof Error) {
      this.#problem = { by, of: result instanceof KeyFault ? result.problem : result.kind };
      console.error(`slack: ${result.message} after ${Math.round((performance.now() - began) / 1000)} s`);
    } else {
      this.#seen = result;
      this.#problem = null;
    }
    this.#tell();
  }

  async #read(by: Reader, signal: AbortSignal): Promise<Seen> {
    if (by === 'app') {
      const me = await this.#app.me();
      if (signal.aborted) throw new Fault({ kind: 'stopped' });
      this.#searchedAt = Date.now();
      return { ...await lookWithApp(this.#app, me, signal), by };
    }
    const { me, ...seen } = await look(signal, undefined, this.#me);
    if (!signal.aborted) this.#me = me;
    return { ...seen, by };
  }
}

/** What the page adds to a thread of the list. `ref` names it when he starts it, and the link is there while no card holds it. */
type Work = { ref?: string; card?: Omit<ThreadCard, 'thread' | 'at'>; links: Links };

/** By the id that each thread has in the list. For direct messages, a card counts that got an earlier one too. */
function workOn({ threads }: Look, cards: ThreadCard[], start: Links): Record<string, Work> {
  const newestFirst = cards.toSorted((a, b) => Number(holdsThread(b)) - Number(holdsThread(a)) || Date.parse(b.at) - Date.parse(a.at));
  return Object.fromEntries(threads.map((shown) => {
    const ref = threadRef(shown)?.id;
    // A thread below a direct message has an id that begins the same.
    const found = newestFirst.find(({ thread }) => thread === shown.id || (thread.startsWith(`${shown.id}/`) && !threads.some(({ id }) => id === thread)));
    const { thread: _, at, ...card } = found ?? {} as ThreadCard;
    const isTaken = newestFirst.some((card) => holdsThread(card) && card.thread === ref);
    return [shown.id, { ...(ref && { ref }), ...(found && { card }), links: ref && !isTaken ? start : {} }];
  }));
}

/** Gives a thread of the list that the server has now, unless a card already works on it. */
function findThread(id: unknown, tenant: string, root: string): ThreadRef {
  const view = inbox.view(tenant);
  if (!view.on) throw new HttpError(409, 'Slack is off');
  if (!view.seen) throw new HttpError(409, 'the server has no list now, so check Slack first');
  const ref = view.seen.threads.map(threadRef).find((ref) => ref?.id === id);
  if (!ref) throw new HttpError(409, 'this thread is not in the list now');
  if (threadCards(root).some((card) => holdsThread(card) && card.thread === ref.id)) throw new HttpError(409, 'this thread is already in work');
  return ref;
}

let tabs: Tabs | null = null;
let listed: () => string[] = () => [];
const app = new SlackApp();
const inbox = new Inbox(() => tabs?.send(CHANNEL, { kind: 'look' }), () => listed(), app);

async function handle({ req, res, path, tenant, site }: Parameters<Page['handle']>[0]): Promise<void> {
  if (tenant === null) return sendText(res, 404, 'not found');
  const at = site.base + MOUNT;
  if (req.method === 'POST' && !fromPage(req)) throw new HttpError(403, 'only the page may do that');
  const sendApp = () => {
    const { canCheck, ...shown } = app.view();
    return sendJson(res, {
      ...shown, reader: chosenReader(),
      links: { ...(canCheck && { check: { href: `${at}api/app/check`, method: 'POST' } }), read: { href: `${at}api/reader`, method: 'POST' } } satisfies Links,
    });
  };
  const sendView = () => {
    const view = inbox.view(tenant);
    if (!view.on) return sendJson(res, { on: false, links: { settings: { href: `${site.base}settings`, method: 'GET' } } satisfies Links });
    const { canCheck, ...shown } = view;
    const start: Links = { start: { href: `${at}api/start`, method: 'POST' } };
    return sendJson(res, {
      ...shown,
      ...(shown.seen && {
        work: workOn(shown.seen, threadCards(site.root), start),
        repositories: repositoriesOf(site.tenants()).map(({ key, name, cards }): Repository & { isHere: boolean } => ({ key, name, isHere: key === tenant, cards })),
        unreadable: unreadableRepositories().map(({ name }) => name),
      }),
      links: { ...(canCheck && { check: { href: `${at}api/check`, method: 'POST' } }), ...start } satisfies Links,
    });
  };
  switch (`${req.method} ${path}`) {
    case 'GET ':
      return sendAsset(res, 'html', builtPage('slack/index.html'));
    case 'GET api/view':
      return sendView();
    case 'POST api/check':
      if (!inbox.isOn(tenant)) throw new HttpError(409, 'Slack is off');
      inbox.check(tenant);
      return sendView();
    case 'GET api/app':
    case 'POST api/app/check': {
      if (!inbox.isOn(tenant)) throw new HttpError(409, 'Slack is off');
      if (req.method === 'POST') app.check();
      return sendApp();
    }
    case 'POST api/reader': {
      if (!inbox.isOn(tenant)) throw new HttpError(409, 'Slack is off');
      const { reader } = await readJsonBody(req);
      if (!isReader(reader)) throw new InputError('reader is not connector or app');
      inbox.chooseReader(reader);
      return sendApp();
    }
    case 'POST api/start': {
      const body = await readJsonBody(req);
      return sendJson(res, sendThread(site, req, body, () => findThread(body.thread, tenant, site.root)));
    }
    case 'GET api/on':
    case 'POST api/on': {
      const owner = site.tenants().find((t) => tenantKey(t) === tenant);
      // Without a link the settings say where the user can choose.
      if (!owner && req.method === 'GET') return sendJson(res, { links: {} });
      if (!owner) throw new HttpError(404, 'no such tenant');
      const key = tenantKey(owner);
      if (req.method === 'POST') {
        const { on } = await readJsonBody(req);
        if (typeof on !== 'boolean') throw new InputError('on is not true or false');
        inbox.choose(key, on);
        site.tabs.linksChanged();
      }
      const isOn = inbox.isOn(key);
      return sendJson(res, {
        name: tenantName(owner), on: isOn,
        links: { choose: { href: `${at}api/on`, method: 'POST' }, ...(isOn && { app: { href: `${at}api/app`, method: 'GET' } }) } satisfies Links,
      });
    }
    default:
      return sendText(res, 404, 'not found');
  }
}

export const slackPage: Page = {
  name: 'Slack',
  mount: MOUNT,
  opensNoTenant: true,
  localOnly: [],
  run: (open, tenants) => {
    tabs = open;
    listed = tenants;
  },
  stop: () => inbox.stop(),
  // Always 0: the same thread shows in each tenant that has it on, so a number on each circle would look like several threads.
  waiting: (tenant) => (inbox.isOn(tenant) ? 0 : null),
  tenants: () => [],
  tellLive() {},
  related: () => [],
  openItems: () => [],
  handle,
};
