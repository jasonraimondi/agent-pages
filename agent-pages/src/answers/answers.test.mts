import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, assert, beforeAll, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import { draftText } from '../../answer.mjs';
import {
  allSubmissions,
  approvalIn,
  claimSubmission,
  deskFacts,
  eaPage,
  numbered,
  takeApproval,
} from '../../ea/server.mts';
import type { HttpError } from '../../http.mts';
import type { Site } from '../../server.mts';
import { dirId, readJson, writeJson } from '../../store.mts';
import { readSubmission, storeSubmission, submit } from './files.mts';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'answers-')));
process.env.AGENT_PAGES_HOME = join(scratch, 'home');

const site = {
  tabs: { send() {}, linksChanged() {}, notify() {} },
  base: '/',
  root: '/',
  related: () => [],
  addressOf: () => ({}),
} as unknown as Site;

const server = createServer((req, res) => {
  const { pathname, searchParams: query } = new URL(req.url!, 'http://localhost');
  eaPage
    .handle({ req, res, path: pathname.slice(1), query, tenant: null, site })
    .catch((err: HttpError) => res.writeHead(err.status ?? 500).end(err.message));
});
let root = '';
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => {
  server.close();
  rmSync(scratch, { recursive: true, force: true });
});

const send = { id: 'send', text: 'Send it.', message: 'Hello all' };
const ticket = { title: 'Pot sizes', team: 'SHOP', state: 'Backlog', person: 'Me', text: 'Ask.' };
const create = {
  id: 'ticket',
  header: 'New ticket',
  question: 'Create it?',
  draft: { ...ticket, teams: [{ key: 'SHOP', name: 'Shop', states: ['Backlog'] }] },
};

const KEY = 'key-of-the-submit';
let desks = 0;

/** A desk whose brief asks for the action `send` and for the approval of a new ticket. */
async function newDesk() {
  const dir = join(scratch, `desk-${++desks}`);
  mkdirSync(dir);
  const post = async (path: string, body: object) => {
    const res = await fetch(root + path, { method: 'POST', body: JSON.stringify(body) });
    return { status: res.status, text: await res.text() };
  };
  const push = (actions: object[], handled: number[] = []) => {
    const shop = { id: 'shop', name: 'Shop', status: 'waiting-on-you', headline: 'It waits.' };
    const workstreams = [{ ...shop, actions, questions: [create] }];
    const brief = { title: 'Desk', asOf: '2026-01-02T03:04:05Z', summary: 'Fine.', workstreams };
    return post('api/push', { dir, brief, handled });
  };
  await push([send]);
  const at = `${dirId(dir)}/api/`;
  const act = (path: string, body: object = {}) =>
    post(at + path, { brief: numbered(join(dir, 'briefs')).at(-1), ...body });
  const save = (body: object = {}) =>
    act('draft', { key: 'shop/send', picked: ['Done'], notes: 'Soon', ...body });
  const view = async () => (await (await fetch(`${root}${at}view`)).json()) as any;
  return { dir, push, act, save, view };
}

type Desk = Awaited<ReturnType<typeof newDesk>>;
type Act = (desk: Desk) => Promise<{ status: number; text: string }>;

/** Gives the cell of each event in each state: what is there afterwards, or the status of the refusal. */
async function tableOf(
  states: Record<string, (desk: Desk) => Promise<unknown>>,
  events: Record<string, Act>,
  stateOf: (desk: Desk) => Promise<string> | string,
) {
  const table: Record<string, string> = {};
  for (const [state, reach] of Object.entries(states)) {
    const cells: string[] = [];
    for (const [event, run] of Object.entries(events)) {
      const desk = await newDesk();
      await reach(desk);
      const before = await stateOf(desk);
      const { status } = await run(desk);
      const after = await stateOf(desk);
      if (status !== 200) assert.strictEqual(after, before, `${event} changed what it refused`);
      cells.push(`${event} ${status === 200 ? after : status}`);
    }
    table[state] = cells.join(' | ');
  }
  return table;
}

const edited = { edit: { text: 'Hi all', newer: false } };
const drafted = (desk: Desk) => desk.save(edited);
const sent = async (desk: Desk) => {
  await drafted(desk);
  return desk.act('submit', { key: KEY });
};
const reworded = { ...send, detail: 'Before noon.' };
const sentAt = async ({ view }: Desk) => (await view()).sent['shop/send']?.at;

it('an answer takes each event in each state', { timeout: 120_000 }, async () => {
  const table = await tableOf(
    {
      blank: async () => {},
      draft: drafted,
      sent,
      reopened: async (desk) => {
        await sent(desk);
        await desk.save({ notes: 'Later' });
      },
      kept: async (desk) => {
        await drafted(desk);
        await desk.push([]);
      },
    },
    {
      save: ({ save }) => save(),
      'save of an older view': ({ save }) =>
        save({ notes: 'Mine', base: { notes: ['what it showed'] } }),
      'save cut off': async ({ save }) => {
        await save({ notes: 'Two', page: 'phone', save: 2 });
        return save({ picked: [], notes: '', page: 'phone', save: 1 });
      },
      clear: ({ save }) => save({ picked: [], notes: '', edit: null }),
      undo: async (desk) =>
        desk.save({ picked: [], notes: '', edit: null, reopened: await sentAt(desk) }),
      'same words': ({ push }) => push([send]),
      'other words': ({ push }) => push([reworded]),
      'his text taken over': ({ push }) => push([{ ...send, message: 'Hi all' }]),
      dropped: ({ push }) => push([]),
      dismiss: async ({ act, view }) => act('dismiss', { id: (await view()).kept?.[0].id ?? '' }),
      submit: ({ act }) => act('submit'),
      'submit again': ({ act }) => act('submit', { key: KEY }),
    },
    async ({ dir, view }) => {
      const { drafts, sent, kept = [], undone } = await view();
      const shown = (name: string, answer?: { picked: string[]; notes: string; edit?: object }) => {
        if (!answer) return [];
        const parts = [
          answer.picked.length && 'pick',
          answer.notes && 'note',
          answer.edit && 'edit',
        ];
        return [`${name}(${parts.filter(Boolean).join()})`];
      };
      const all = [
        ...shown('draft', drafts['shop/send']),
        ...shown('sent', sent['shop/send']),
        ...kept.map(({ message, notes }: any) =>
          shown('kept', { picked: [], notes, edit: message }).join(),
        ),
        ...('shop/send' in undone ? ['undone'] : []),
      ];
      return `${all.join(' ') || 'blank'} ${allSubmissions(dir).length}`;
    },
  );
  assert.deepStrictEqual(table, {
    blank:
      'save draft(pick,note) 0 | save of an older view 409 | save cut off draft(pick,note) 0 | clear blank 0 | undo blank 0 | same words blank 0 | other words blank 0 | his text taken over blank 0 | dropped blank 0 | dismiss blank 0 | submit 400 | submit again 400',
    draft:
      'save draft(pick,note,edit) 0 | save of an older view 409 | save cut off draft(pick,note,edit) 0 | clear blank 0 | undo blank 0 | same words draft(pick,note,edit) 0 | other words draft(note,edit) 0 | his text taken over draft(note) 0 | dropped kept(note,edit) 0 | dismiss draft(pick,note,edit) 0 | submit sent(pick,note,edit) 1 | submit again sent(pick,note,edit) 1',
    sent: 'save draft(pick,note,edit) sent(pick,note,edit) 1 | save of an older view 409 | save cut off draft(pick,note,edit) sent(pick,note,edit) 1 | clear sent(pick,note,edit) 1 | undo sent(pick,note) undone 1 | same words sent(pick,note,edit) 1 | other words blank 1 | his text taken over sent(pick,note) 1 | dropped blank 1 | dismiss sent(pick,note,edit) 1 | submit 400 | submit again sent(pick,note,edit) 1',
    reopened:
      'save draft(pick,note,edit) sent(pick,note,edit) 1 | save of an older view 409 | save cut off draft(pick,note,edit) sent(pick,note,edit) 1 | clear sent(pick,note,edit) 1 | undo sent(pick,note) undone 1 | same words draft(pick,note,edit) sent(pick,note,edit) 1 | other words draft(note,edit) 1 | his text taken over draft(note) 1 | dropped kept(note) 1 | dismiss draft(pick,note,edit) sent(pick,note,edit) 1 | submit sent(pick,note,edit) 2 | submit again draft(pick,note,edit) sent(pick,note,edit) 1',
    kept: 'save 404 | save of an older view 404 | save cut off 404 | clear 404 | undo 404 | same words kept(note,edit) 0 | other words kept(note,edit) 0 | his text taken over kept(note,edit) 0 | dropped kept(note,edit) 0 | dismiss blank 0 | submit 400 | submit again 400',
  });
});

const approves = { 'shop/ticket': draftText(ticket) };
const approved = async ({ act }: Desk) => {
  await act('draft', { key: 'shop/ticket', picked: ['Create the ticket'], notes: '' });
  await act('submit', { key: KEY, approves });
};
const tried = (run: () => unknown) => {
  try {
    return { status: run() === null ? 404 : 200, text: '' };
  } catch (err) {
    return { status: 409, text: (err as Error).message };
  }
};
const claim = ({ dir }: Desk) => tried(() => claimSubmission(dir));
const take = ({ dir }: Desk) => tried(() => takeApproval(dir, 1, 'shop/ticket', ticket.title));

it('a submission takes each event in each state', { timeout: 120_000 }, async () => {
  const table = await tableOf(
    {
      unread: approved,
      claimed: async (desk) => {
        await approved(desk);
        claim(desk);
      },
      handled: async (desk) => {
        await approved(desk);
        await desk.push([send], [1]);
      },
      taken: async (desk) => {
        await approved(desk);
        claim(desk);
        take(desk);
      },
    },
    {
      claim: async (desk) => claim(desk),
      handle: ({ push }) => push([send], [1]),
      'read the approval': async ({ dir }) => tried(() => approvalIn(dir, 1, 'shop/ticket')),
      'take the approval': async (desk) => take(desk),
      'open it again': ({ act }) =>
        act('draft', { key: 'shop/ticket', picked: ["Don't create"], notes: '' }),
      'submit again': ({ act }) => act('submit', { key: KEY, approves }),
    },
    ({ dir }) => {
      const { unread, unhandled } = deskFacts(dir);
      const stage = unread.length ? 'unread' : unhandled.length ? 'claimed' : 'handled';
      const isTaken = existsSync(join(dir, 'submissions', '1.shop+ticket.taken'));
      const stands = tried(() => approvalIn(dir, 1, 'shop/ticket')).status === 200;
      return `${stage}${isTaken ? ' taken' : ''}${stands ? ' stands' : ''}`;
    },
  );
  assert.deepStrictEqual(table, {
    unread:
      'claim claimed stands | handle handled | read the approval unread stands | take the approval unread taken | open it again unread | submit again unread stands',
    claimed:
      'claim 404 | handle handled | read the approval claimed stands | take the approval claimed taken | open it again claimed | submit again claimed stands',
    handled:
      'claim 404 | handle handled | read the approval 409 | take the approval handled taken | open it again handled | submit again handled',
    taken:
      'claim 404 | handle handled taken | read the approval 409 | take the approval 409 | open it again claimed taken | submit again claimed taken',
  });
});

it('a submission that another server stored first stays as it is', async () => {
  const { dir } = await newDesk();
  const submissionOf = (notes: string) => ({
    brief: 1,
    submission: { submittedAt: '2026-01-02T03:04:05.000Z', notes, workstreams: [] },
  });
  assert.isTrue(Effect.runSync(storeSubmission(dir, 1, submissionOf('First'))));
  assert.isFalse(Effect.runSync(storeSubmission(dir, 1, submissionOf('Second'))));
  assert.strictEqual(readSubmission(dir, 1).submission.notes, 'First');
});

it('answers that another server sends in the middle of a Submit are not sent again', async () => {
  const { dir, act } = await newDesk();
  await act('draft', { key: 'shop/ticket', picked: ['Create the ticket'], notes: '' });
  const sent = () => numbered(join(dir, 'submissions'));
  const body = { brief: 1, approves };
  const interrupted = {
    ...body,
    // Read after the desk, so this is where the other server gets in.
    get seen() {
      if (sent().length === 0) Effect.runSync(submit(dir, body, 'key-of-the-phone'));
      return undefined;
    },
  };
  assert.throws(() => Effect.runSync(submit(dir, interrupted, KEY)), 'nothing to submit');
  assert.deepStrictEqual(sent(), [1]);
});

/** Sends a message with a ticket, and the other server stores one with `key` while this one reads the ticket. */
async function messageDuringAnother(key: string) {
  const { dir, act } = await newDesk();
  const list = join(scratch, 'home', 'desks.json');
  writeJson(list, {
    ...(readJson(list) as object),
    [dirId(dir)]: { dir, tenant: '/projects/shop' },
  });
  const stored = {
    brief: 1,
    key,
    submission: {
      submittedAt: '2026-01-02T03:04:05.000Z',
      notes: '',
      workstreams: [],
      message: { workstream: 'request-1', isNew: true, mode: 'auto' as const, text: 'Begin.' },
    },
  };
  const row = { number: 'SHOP-7', title: 'Pots', url: 'https://linear.app/shop/issue/SHOP-7' };
  const linear = {
    isOn: () => true,
    tickets: () => {
      Effect.runSync(storeSubmission(dir, 1, stored));
      return { tickets: [row], isReading: false };
    },
  };
  Object.assign(site, { linear });
  const message = { key: KEY, text: 'Begin.', mode: 'auto', ticket: 'SHOP-7' };
  const { text } = await act('message', message);
  return [text, numbered(join(dir, 'submissions')).length];
}

it('a message that two servers get at once is stored once, and another one is not lost', async () => {
  const first = '{"n":1,"workstream":"request-1"}';
  assert.deepStrictEqual(await messageDuringAnother(KEY), [first, 1]);
  const second = '{"n":2,"workstream":"request-2"}';
  assert.deepStrictEqual(await messageDuringAnother('key-of-the-phone'), [second, 2]);
});

it('a text that is kept because its item was dropped does not become an answer when the page sends it again', async () => {
  const { push, save, view } = await newDesk();
  await push([]);
  const text = { notes: 'Typed late', page: 'phone', save: 5 };
  await save({ ...text, brief: 1, dropped: 'one' });
  await push([send]);
  assert.strictEqual((await save(text)).text, '{"ok":true,"late":true}');
  const { drafts, kept } = await view();
  assert.deepStrictEqual([drafts, kept.map((k: any) => k.notes)], [{}, ['Typed late']]);
});
