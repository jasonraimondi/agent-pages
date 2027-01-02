import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { pages as servedPages } from '../agent-pages/page-list.ts';
import { featureOf } from '../agent-pages/src/telemetry/features.ts';
import { tenantKey, tenantPath } from '../agent-pages/tenant.ts';
import { cleanUp, fakeHerdr, guard, questions, startPages, until, workstream } from './page-harness.ts';

type Answer = { status: number; text: string };

/** Sends one request and gives its answer, of a stream only the beginning. */
async function ask(url: string, method: string, headers: Record<string, string> = {}): Promise<Answer> {
  const end = new AbortController();
  const body = method === 'GET' || method === 'HEAD' ? undefined : '{}';
  const res = await fetch(url, { method, headers, body, redirect: 'manual', signal: end.signal });
  const first = res.headers.get('content-type') === 'text/event-stream' && await res.body!.getReader().read();
  const text = first ? Buffer.from(first.value!).toString() : `${res.headers.get('location') ?? ''}${await res.text()}`;
  end.abort();
  return { status: res.status, text };
}

/**
 * What each route asks for besides the token and, unless it is a GET, the origin. A new route fails the test until its line is here.
 * - local: only this machine, and no proxy
 * - page: only a page that this server served, so a request without an origin is refused
 * - tenant: an address without a tenant leads to the start page
 * - own: the answer holds only what the tenant of the address owns
 */
const CHECKS = `
ALL ea/*
POST ea/api/push local
POST ea/api/entry local
POST ea/api/ticket local
POST ea/api/close local
POST ea/api/handover local
POST ea/api/close-old page
ALL ea/api/close-old
GET ea/api/waits
POST ea/api/waits page
GET ea/ tenant own
ALL ea/:id
ALL ea/:new/*
GET ea/:new/ tenant
GET ea/:new/events
GET ea/:new/api/view
GET ea/:new/api/tickets
POST ea/:new/api/tickets/refresh
GET ea/:new/api/ticket
POST ea/:new/api/close-ticket page
GET ea/:new/api/closing
POST ea/:new/api/message
ALL ea/:id/*
GET ea/:id/ tenant
GET ea/:id/events
GET ea/:id/api/view
GET ea/:id/api/tickets
POST ea/:id/api/tickets/refresh
GET ea/:id/api/ticket
POST ea/:id/api/close-ticket page
GET ea/:id/api/closing
GET ea/:id/api/pulls
GET ea/:id/api/unread
GET ea/:id/api/source
GET ea/:id/api/handoff
GET ea/:id/api/past
GET ea/:id/api/file
GET ea/:id/api/picture
POST ea/:id/api/attach
POST ea/:id/api/draft
POST ea/:id/api/dismiss
POST ea/:id/api/parallel page
POST ea/:id/api/star page
POST ea/:id/api/later page
POST ea/:id/api/note
POST ea/:id/api/message
POST ea/:id/api/unlink page
GET ea/:id/api/ea
POST ea/:id/api/start page
POST ea/:id/api/close-old page
POST ea/:id/api/focus
POST ea/:id/api/submit
ALL notebook/*
GET notebook/ tenant
GET notebook/api/files
GET notebook/api/folder
GET notebook/api/note
ALL /*
GET / tenant
GET /events
GET /api/sessions own
GET /api/session
GET /api/file
GET /api/picture
GET /api/handoff
POST /api/push local
POST /api/draft
POST /api/round-note
POST /api/veto
POST /api/attach
POST /api/submit
POST /api/abort
POST /api/close local
POST /api/done local
POST /api/move
POST /api/focus
POST /api/dismiss
`.trim().split('\n');

test('every route of a page keeps the checks that are listed for it', async (t) => {
  const pages = await startPages(t);
  const shop = pages.repository('shop');
  const blog = pages.repository('blog');
  const desk = new URL(await pages.briefIn(shop, 'desk', workstream('a', questions('one')))).pathname.split('/').at(-2)!;
  const grill = new URL(await pages.round('grill', questions('two'), shop));
  await pages.round('other', questions('three'), blog);
  const root = `${grill.origin}/${grill.pathname.split('/')[1]}/`;
  const session = grill.hash.slice(1);
  const query = `?${new URLSearchParams({ id: session, session, workstream: 'a', number: 'MAC-1' })}`;
  const other = { origin: 'http://evil.example' };
  const proxied = { 'x-forwarded-for': '10.0.0.2' };
  const holds = ({ text }: Answer) => text.includes(desk) || text.includes(session);

  assert.deepEqual(servedPages.filter(({ routes }) => !routes).map(({ name }) => name), ['Slack', 'Later'], 'the pages whose routes this test cannot see');
  const routes = servedPages.flatMap(({ mount, routes = [] }) =>
    routes.map(({ method, path }) => ({ method, mount, path })));
  const seen: string[] = [];
  const known = new Set<string>();
  for (const { method, mount, path } of routes) {
    const shown = `${method} ${mount || '/'}${path.slice(1)}`.replace(/:id\{new-[^}]*\}/, ':new').replace('//', '/');
    if (known.has(shown)) continue;
    known.add(shown);
    const below = (mount + path.slice(1)).replace(/:id\{[^}]*\}/, `new-${tenantKey(blog)}`).replace(':id', desk).replace(/\*$/, 'nowhere') + query;
    const verb = method === 'ALL' ? 'PUT' : method;
    const own = root + tenantPath(shop) + below;

    for (const token of ['', 'nope/', `${root.split('/')[3].toUpperCase()}x/`])
      assert.deepEqual(await ask(`${grill.origin}/${token}${tenantPath(shop)}${below}`, verb), { status: 404, text: 'not found' }, `${shown} without the token`);
    if (verb !== 'GET') for (const origin of [other.origin, 'null'])
      assert.deepEqual(await ask(own, verb, { origin }), { status: 403, text: 'wrong origin' }, `${shown} from another origin`);
    assert.equal((await ask(own, 'HEAD')).status, path === '/api/close-old' ? 200 : 404, `HEAD ${shown}`);

    const plain = await ask(own, verb);
    const checks = [
      (await ask(own, verb, proxied)).text === 'only this machine may do that' && 'local',
      plain.status === 403 && plain.text.startsWith('only the page may') && 'page',
      verb === 'GET' && (await ask(root + below, verb)).text.includes('content="0;url=/"') && 'tenant',
      verb === 'GET' && holds(plain) && !holds(await ask(root + tenantPath(blog) + below, verb)) && 'own',
    ];
    seen.push([shown, ...checks.filter(Boolean)].join(' '));
  }
  assert.deepEqual(seen, CHECKS);
});

/**
 * The routes that are no use of a feature: what a page or an agent asks by itself, a save while the user types, and the settings.
 * A new route fails the test until it is here or in `COUNTED` of `src/telemetry/features.ts`. `ANY` is a path of `server.ts`, whatever the method.
 */
const NOT_COUNTED = `
ALL ea/*
POST ea/api/push
POST ea/api/entry
POST ea/api/ticket
POST ea/api/close
POST ea/api/handover
POST ea/api/close-old
ALL ea/api/close-old
GET ea/api/waits
POST ea/api/waits
GET ea/
ALL ea/:id
ALL ea/:id/*
GET ea/:id/events
GET ea/:id/api/view
GET ea/:id/api/tickets
POST ea/:id/api/tickets/refresh
GET ea/:id/api/ticket
GET ea/:id/api/closing
GET ea/:id/api/pulls
GET ea/:id/api/unread
GET ea/:id/api/source
GET ea/:id/api/handoff
GET ea/:id/api/file
GET ea/:id/api/picture
POST ea/:id/api/draft
POST ea/:id/api/dismiss
POST ea/:id/api/note
GET ea/:id/api/ea
ALL notebook/*
GET notebook/api/files
GET notebook/api/folder
GET notebook/api/note
ALL *
GET events
GET api/sessions
GET api/session
GET api/file
GET api/picture
GET api/handoff
POST api/push
POST api/draft
POST api/round-note
POST api/close
POST api/done
GET slack/api/view
GET slack/api/app
POST slack/api/app/check
POST slack/api/reader
GET slack/api/on
POST slack/api/on
GET later/api/view
GET api/helpers
POST api/helpers
POST api/helpers/take-back
GET api/linear
POST api/linear
POST api/linear/check
GET api/linear/teams
ANY api/ping
ANY api/tabs
ANY api/usage
ANY api/pages
ANY api/tenants
ANY api/attention
ANY api/helpers
ANY api/linear
ANY stream
ANY api/stop
`.trim().split('\n');

test('every route is counted as a feature, or named as not counted', () => {
  const source = (path: string) => readFileSync(join(import.meta.dirname, '..', 'agent-pages', path), 'utf8');
  // These answer without a list of routes, so their source has to tell.
  const casesOf = (path: string, mount: string) => [...source(path).matchAll(/case '([A-Z]+) ([^']*)'/g)].map(([, method, below]) => ({ method, path: mount + below }));
  const routes = [
    ...servedPages.flatMap(({ mount, routes = [] }) => routes.map(({ method, path }) => ({ method, path: mount + path.slice(1).replace(/:id\{[^}]*\}/, ':id') }))),
    ...casesOf('slack/server.ts', 'slack/'), ...casesOf('later/server.ts', 'later/'), ...casesOf('server.ts', ''),
    ...[...source('server.ts').matchAll(/rest === '([^']+)'/g)].map(([, path]) => ({ method: 'ANY', path })),
  ];
  const isCounted = ({ method, path }: { method: string; path: string }) =>
    (method === 'ANY' ? ['GET', 'POST'] : [method]).some((verb) => featureOf(verb, path) !== undefined);
  const others = new Set(routes.filter((route) => !isCounted(route)).map(({ method, path }) => `${method} ${path}`));
  assert.deepEqual([...others], NOT_COUNTED);
});

/** Starts the server of `simple-page.ts` and gives the address below its token. */
async function startSimple(t: TestContext): Promise<string> {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'simple-page-')));
  fakeHerdr(scratch);
  const server = guard(scratch, [process.execPath, join(import.meta.dirname, 'simple-page.ts')], {
    ...process.env,
    PATH: `${scratch}:${process.env.PATH}`, HOME: scratch, AGENT_PAGES_HOME: join(scratch, 'home'), AGENT_PAGES_PORT: '0',
    AGENT_PAGES_LINEAR_URL: 'http://127.0.0.1:9/', AGENT_PAGES_SLACK_URL: 'http://127.0.0.1:9/',
  });
  cleanUp(t, server.stop);
  const saved = join(scratch, 'home', 'server.json');
  await Promise.race([until(() => existsSync(saved), true), server.ended]);
  const { port, token } = JSON.parse(readFileSync(saved, 'utf8'));
  return `http://127.0.0.1:${port}/${token}/`;
}

test('a page that brings only a Hono app and no answers about desks is behind every check of the server', async (t) => {
  const root = await startSimple(t);
  const origin = new URL(root).origin;
  const at = `${root}t/shop/simple/`;
  const send = (path: string, init?: RequestInit) => fetch(at + path, { method: 'POST', body: '{"a":1}', ...init });
  const text = async (answer: Promise<Response>) => {
    const res = await answer;
    return [res.status, await res.text()];
  };

  assert.deepEqual(await text(fetch(`${at}api/words?asked=a%20b`)), [200, '{"tenant":"shop","asked":"a b"}']);
  assert.deepEqual(await text(send('api/words', { headers: { origin } })), [201, '{"a":1}']);
  assert.deepEqual(await text(fetch(`${at}api/words`, { method: 'HEAD' })), [200, '']);
  assert.deepEqual(await text(fetch(`${at}nowhere`)), [404, 'not found']);
  assert.deepEqual(await text(fetch(`${at}api/fault`)), [500, 'it broke']);
  const page = await fetch(at, { headers: { accept: 'text/html' } });
  assert.match(page.headers.get('set-cookie')!, /^agent-pages-start-/);
  assert.equal(await page.text(), '<h1>Simple</h1>');

  assert.deepEqual(await text(fetch(`${origin}/t/shop/simple/api/words`)), [404, 'not found']);
  assert.deepEqual(await text(send('api/words', { headers: { origin: 'http://evil.example' } })), [403, 'wrong origin']);
  assert.match(String(await text(fetch(`${root}simple/`))), /url=\//);
  const proxied = { headers: { 'x-forwarded-for': '10.0.0.2' } };
  assert.deepEqual(await text(send('api/read')), [200, 'a file of this machine']);
  assert.deepEqual(await text(send('api/read', proxied)), [403, 'only this machine may do that']);
  for (const odd of ['%61pi/read', 'api/rea%64', 'api%2Fread', 'api/read/']) assert.deepEqual(await text(send(odd, proxied)), [404, 'not found'], odd);

  const pages = await (await fetch(`${root}t/shop/api/pages`)).json();
  assert.deepEqual(pages.map(({ name }: { name: string }) => name), ['Simple', 'Grills']);
  assert.deepEqual(await text(fetch(`${root}t/shop/api/tenants`)).then(([status]) => status), 200);
  assert.deepEqual(await text(fetch(`${root}t/shop/api/sessions`)), [200, '[]']);
  const cookie = page.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await fetch(`${origin}/`, { headers: { cookie } })).status, 200);
});
