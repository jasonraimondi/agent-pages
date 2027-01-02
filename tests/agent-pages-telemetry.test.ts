import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { tenantKey, tenantPath } from '../agent-pages/tenant.ts';
import { fakeClaude, shopDay } from './fake-claude.ts';
import { fakeSignIn, fakeStore, SIGN_IN } from './fake-store.ts';
import { cleanUp, questions, settled, startPages, until, workstream } from './page-harness.ts';

const counted = join(import.meta.dirname, 'counted-pages.ts');

/** Written a second time on purpose: whatever else may leave has to be added here too. */
const FEATURES = [
  'blocked.focus',
  'brief.attach', 'brief.close_ticket', 'brief.later', 'brief.message', 'brief.next', 'brief.parallel', 'brief.past', 'brief.star', 'brief.submit', 'brief.unlink',
  'counting.on',
  'ea.close_old', 'ea.focus', 'ea.start',
  'grill.abort', 'grill.attach', 'grill.dismiss', 'grill.focus', 'grill.move', 'grill.submit', 'grill.veto',
  'page.brief', 'page.grill', 'page.later', 'page.notebook', 'page.settings', 'page.slack',
  'repositories.reorder',
  'slack.check', 'slack.start',
  'viewer.open',
];
const WORDS: Record<string, string[]> = {
  outcome: ['ok', 'refused', 'failed'],
  mode: ['auto', 'plan', 'brainstorm', 'research', 'build', 'later', 'ticket', 'ask'],
};
const NUMBERS = ['ms', 'answered', 'escalated', 'unclear', 'vetoes', 'attachments'];
const HEADERS = ['accept', 'accept-encoding', 'accept-language', 'authorization', 'connection', 'content-length', 'content-type', 'host', 'sec-fetch-mode', 'stream-name', 'user-agent'];

type Sent = { feature: string; outcome: string } & Record<string, string | number>;

/** Reads a request field by field, and fails for each field or value that is not on the lists above. */
function usesIn(body: string, since: number): Sent[] {
  const { resourceLogs: [{ scopeLogs: [{ logRecords, ...scopeLog }], ...resourceLog }], ...rest } = JSON.parse(body);
  assert.deepEqual([rest, resourceLog, scopeLog], [
    {},
    { resource: { attributes: [{ key: 'service.name', value: { stringValue: 'agent-pages' } }], droppedAttributesCount: 0 } },
    { scope: { name: 'agent-pages' } },
  ]);
  assert.equal(JSON.parse(body).resourceLogs.length, 1);
  assert.equal(JSON.parse(body).resourceLogs[0].scopeLogs.length, 1);
  return logRecords.map(({ timeUnixNano, observedTimeUnixNano, body: name, attributes, ...others }: any) => {
    assert.deepEqual(others, { droppedAttributesCount: 0 });
    assert.match(timeUnixNano, /^\d{13}000000$/);
    assert.equal(observedTimeUnixNano, timeUnixNano);
    const at = Number(timeUnixNano.slice(0, 13));
    assert.ok(at >= since && at <= Date.now(), timeUnixNano);
    assert.deepEqual(Object.keys(name), ['stringValue']);
    assert.ok(FEATURES.includes(name.stringValue), name.stringValue);
    const fields = attributes.map(({ key, value, ...more }: any) => {
      assert.deepEqual(more, {});
      const [[type, said], ...none] = Object.entries<any>(value);
      assert.deepEqual(none, []);
      if (Object.hasOwn(WORDS, key)) assert.ok(type === 'stringValue' && WORDS[key].includes(said), `${key} ${said}`);
      else assert.ok(NUMBERS.includes(key) && type === 'intValue' && Number.isInteger(said) && said >= 0 && said < 60_000, `${key} ${said}`);
      return [key, said];
    });
    assert.equal(new Set(fields.map(([key]: [string]) => key)).size, fields.length);
    return { feature: name.stringValue, ...Object.fromEntries(fields) };
  });
}

/** Sends requests as a page does. */
function asPage(root: string) {
  const { origin } = new URL(root);
  return async (path: string, body?: object | string, status = 200) => {
    const init = body === undefined ? {} : { method: 'POST', headers: { origin }, body: typeof body === 'string' ? body : JSON.stringify(body) };
    const res = await fetch(new URL(path, root), { ...init, redirect: 'manual' });
    const text = await res.text();
    assert.equal(res.status, status, `${path}: ${text}`);
    return res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
  };
}

test('every feature on the list arrives, and nothing that anybody wrote goes with it', async (t) => {
  const MARK = 'marigold';
  const since = Date.now();
  const store = await fakeStore(t);
  const bin = realpathSync(mkdtempSync(join(tmpdir(), 'telemetry-')));
  cleanUp(t, async () => rmSync(bin, { recursive: true, force: true }));
  const day = shopDay();
  for (const message of day.messages) message.text += ` ${MARK}`;
  for (const answer of Object.values(day.answers)) answer.line += ` ${MARK}`;
  const pages = await startPages(t, {
    ...fakeSignIn(t).env,
    AGENT_PAGES_CLAUDE: fakeClaude(bin, day).program,
    OTEL_RESOURCE_ATTRIBUTES: `host.name=${MARK},service.name=${MARK}`,
    OTEL_SERVICE_NAME: MARK,
    OTEL_EXPORTER_OTLP_HEADERS: `x-${MARK}=${MARK}`,
  }, counted);
  const agentPane = { host: 'app', id: MARK, label: MARK, raise: ['-a', MARK] };
  const repo = pages.repository(MARK);
  const ticket = `${MARK.toUpperCase()}-7`;
  const marked = (...ids: string[]) => ({ questions: questions(...ids).questions.map((q) => ({ ...q, header: MARK, question: `${MARK}?` })) });
  const parts = {
    questions: marked('a', 'b', 'c').questions.map((q, i) => ({ ...q, escalated: i === 0 })),
    settled: settled.map((s) => ({ ...s, decision: MARK, reason: MARK })),
  };
  const card = workstream(MARK, { name: MARK, headline: MARK, tickets: [ticket], ...parts });
  await pages.briefWith(MARK, { tenant: repo, agentPane, summary: MARK }, card);
  const desk = await pages.briefWith(MARK, { tenant: repo, agentPane, summary: MARK }, card);
  const root = desk.replace(/t\/[^/]+\/ea\/.*/, '');
  const shop = root + tenantPath(repo);
  const send = asPage(shop);
  const onDesk = (path: string, body?: object | string, status?: number) => send(desk + path, body, status);

  await send('api/telemetry', { on: true, address: store.url });
  await onDesk('');
  for (const path of ['', 'later/', 'notebook/', 'settings']) await send(path);
  await onDesk(`api/past?workstream=${MARK}`);
  await onDesk('api/star', { workstream: MARK, on: true });
  await onDesk('api/parallel', { on: true });
  await onDesk('api/later', { key: `${MARK}/c`, brief: 2, on: true });
  const file = await onDesk(`api/attach?brief=2&key=${MARK}/a&name=${MARK}.txt`, MARK);
  const note = `${MARK} ${file.marker}`;
  await onDesk('api/draft', { key: `${MARK}/a`, brief: 2, picked: ['Yes'], notes: note });
  await onDesk('api/draft', { key: `${MARK}/b`, brief: 2, picked: [], notes: '', unclear: true });
  await onDesk('api/draft', { key: `${MARK}/settled/gate`, brief: 2, picked: ['Veto'], notes: MARK });
  await onDesk('api/submit', { key: `submit-${MARK}`, brief: 2 });
  await onDesk('api/submit', { key: `empty-${MARK}`, brief: 2 }, 400);
  for (const [i, mode] of ['auto', 'ask'].entries()) await onDesk('api/message', { key: `message-${MARK}-${i}`, workstream: MARK, mode, text: MARK });
  await onDesk('api/message', { key: `message-${MARK}-x`, workstream: MARK, mode: MARK, text: MARK }, 400);
  await onDesk('api/focus', {});
  await onDesk('api/start', {});
  await onDesk(`api/close-old?handover=${MARK}`, {}, 409);

  await send('api/linear', { on: false, isLocal: true });
  const tickets = join(pages.notebook, 'topics', 'ea', 'artifacts', '2026-12-31-0323-tickets', tenantKey(repo));
  mkdirSync(tickets, { recursive: true });
  writeFileSync(join(tickets, 'MAC-1.json'), JSON.stringify({ title: MARK, state: 'Todo', words: MARK, history: [{ at: '2026-01-02T03:04:05Z', state: 'Todo' }] }));
  await onDesk('api/close-ticket', { number: 'MAC-1', state: 'Done', was: 'Todo' });

  await send('slack/api/on', { on: true });
  await send('slack/');
  await send('slack/api/check', {});
  await until(async () => (await send('slack/api/view')).seen?.threads.length > 0, true);
  const { work } = await send('slack/api/view');
  const { ref } = Object.values<any>(work).find(({ links }) => links.start);
  await send('slack/api/start', { key: `slack-${MARK}-1`, thread: ref, repository: tenantKey(repo), mode: 'plan', text: MARK });
  const linked = (await onDesk('api/view')).workstreams.concat((await onDesk('api/view')).offBrief).find(({ threads }: any) => threads);
  await onDesk('api/unlink', { workstream: linked.id, thread: linked.threads[0].id });

  const round = { ...parts, title: MARK };
  const grill = async (name: string) => {
    const address = new URL(await pages.round(name, round, repo, { agentPane, topic: MARK }));
    return address.hash.slice(1);
  };
  const [one, two] = [await grill(`${MARK}-1`), await grill(`${MARK}-2`)];
  const upload = await send(`api/attach?session=${one}&round=1&id=a&name=${MARK}.txt`, MARK);
  await send('api/draft', { session: one, round: 1, id: 'a', selected: ['Yes'], notes: `${MARK} ${upload.marker}`, unclear: false });
  await send('api/draft', { session: one, round: 1, id: 'b', selected: [], notes: '', unclear: true });
  await send('api/veto', { session: one, round: 1, id: 'gate', vetoed: true, reason: '' });
  await send('api/veto', { session: one, round: 1, id: 'gate', vetoed: true, reason: MARK });
  await send('api/submit', { session: one, round: 1, key: `grill-${MARK}` });
  await send('api/focus', { session: one });
  await send('api/abort', { session: two, round: 1 });
  await send('api/move', { session: two, group: 'done' });
  await send('api/dismiss', { session: two });

  await send(`${root}api/attention`, { id: MARK, action: 'set', agent: MARK, cwd: repo, kind: 'permission', tool: MARK, summary: MARK, agentPane: { host: 'herdr', id: 't5' } });
  const [alert] = await send('api/attention');
  await send('api/attention/focus', { id: alert.id });
  await send('api/tenants/order', { order: [tenantKey(repo), MARK] });
  await send(`api/${MARK}`, {}, 404);
  for (const name of ['viewer.open', 'brief.next']) await send(`api/uses/${name}?title=${MARK}`, { feature: MARK, mode: MARK, outcome: MARK, ms: MARK, counts: { answered: MARK } }, 204);
  for (const name of [MARK, '', 'page.brief', `viewer.open/${MARK}`, `viewer.open%20${MARK}`]) await send(`api/uses/${name}`, { feature: 'viewer.open' }, 404);

  const uses = () => store.arrived.flatMap(({ body }) => usesIn(body, since));
  await until(() => [...new Set(uses().map(({ feature }) => feature))].sort(), FEATURES);
  const last = uses().length;
  await sleep(300);
  assert.equal(uses().length, last);

  const { token } = JSON.parse(readFileSync(join(pages.folder('home'), 'server.json'), 'utf8'));
  for (const { path, headers, body } of store.arrived) {
    assert.equal(path, 'POST /api/default/v1/logs');
    assert.deepEqual(Object.keys(headers).filter((name) => !HEADERS.includes(name)), []);
    const { authorization, ...others } = headers;
    assert.deepEqual([authorization, headers['stream-name'], headers['content-type']], [SIGN_IN, 'agent_pages', 'application/json']);
    const raw = `${JSON.stringify(others)}${body}`.toLowerCase();
    for (const secret of [MARK, token, pages.userHome, hostname(), 'mac-1', one, two, desk.split('/').at(-2)!]) assert.ok(!raw.includes(secret.toLowerCase()), secret);
  }
  const of = (name: string) => uses().filter(({ feature }) => feature === name).map(({ feature: _, ms: __, ...rest }) => rest);
  const counts = { answered: 1, escalated: 1, unclear: 1, vetoes: 1, attachments: 1 };
  assert.deepEqual(of('brief.submit'), [{ outcome: 'ok', ...counts }, { outcome: 'refused' }]);
  assert.deepEqual(of('grill.submit'), [{ outcome: 'ok', ...counts }]);
  assert.deepEqual(of('brief.message'), [{ outcome: 'ok', mode: 'auto' }, { outcome: 'ok', mode: 'ask' }, { outcome: 'refused' }]);
  assert.deepEqual(of('grill.veto'), [{ outcome: 'ok' }], 'the reason that he types is no second veto');
  for (const name of ['viewer.open', 'brief.next']) assert.deepEqual(of(name), [{ outcome: 'ok' }]);
  assert.deepEqual(of('ea.close_old'), [{ outcome: 'refused' }]);
});

/** A server with a desk, a 1Password and a way to ask as a page. It sends every 5 seconds, as in use, or often with `counted`. */
async function setUp(t: TestContext, { script, env }: { script?: string; env?: Record<string, string> } = {}) {
  const signIn = fakeSignIn(t);
  const pages = await startPages(t, { ...signIn.env, ...env }, script);
  const send = asPage(await pages.brief('desk', workstream('a')));
  const telemetry = '../../api/telemetry';
  return {
    signIn, pages, send,
    star: (on = true) => send('api/star', { workstream: 'a', on }),
    turnOn: (address: string, status?: number) => send(telemetry, { on: true, address }, status),
    turnOff: () => send(telemetry, { on: false }),
    view: () => send(telemetry),
    kind: async () => (await send(telemetry)).delivery?.kind,
  };
}
const featuresIn = (arrived: { body: string }[]) => arrived.flatMap(({ body }) => usesIn(body, 0)).map(({ feature }) => feature);

describe('the switch', { concurrency: 3 }, () => {
  test('gives a page the links to tell its uses only while it is on', async (t) => {
    const store = await fakeStore(t);
    const { pages, send, turnOn, turnOff } = await setUp(t, { script: counted });
    const shop = new URL('../../', await pages.brief('desk', workstream('a')));
    const links = async () => [...((await fetch(new URL('api/pages', shop))).headers.get('link') ?? '').matchAll(/<([^>]+)>; rel="([^"]+)"/g)].map(([, href, rel]) => [href, rel]);
    const use = () => send(new URL('api/uses/viewer.open', shop).href, '', 204);
    assert.deepEqual(await links(), []);
    await use();
    await turnOn(store.url);
    assert.deepEqual(await links(), ['viewer.open', 'brief.next'].map((name) => [`${shop.pathname}api/uses/${name}`, name]));
    await use();
    await until(() => featuresIn(store.arrived).sort(), ['counting.on', 'viewer.open']);
    await turnOff();
    assert.deepEqual(await links(), []);
    await use();
    await sleep(500);
    assert.deepEqual(featuresIn(store.arrived).sort(), ['counting.on', 'viewer.open']);
  });

  test('is off at first, and then nothing is sent and no sign-in is read', async (t) => {
    const store = await fakeStore(t);
    const { signIn, star, view } = await setUp(t, { env: { OTEL_EXPORTER_OTLP_ENDPOINT: store.url, OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: store.url } });
    const { links: { choose }, ...shown } = await view();
    assert.match(choose.href, /\/api\/telemetry$/);
    assert.deepEqual(shown, { on: false, address: '' });
    await star();
    await sleep(5_500);
    assert.deepEqual([store.arrived, signIn.reads()], [[], []]);
  });

  test('sends once it is on, and off loses also what waits in memory', async (t) => {
    const store = await fakeStore(t);
    const { signIn, star, turnOn, turnOff, view, kind } = await setUp(t);
    await turnOn(store.url);
    await star();
    await until(kind, 'sent');
    assert.ok(Date.now() - (await view()).delivery.at < 15_000);
    assert.deepEqual(featuresIn(store.arrived).sort(), ['brief.star', 'counting.on']);
    assert.deepEqual(signIn.reads(), ['AGENT_PAGES_TELEMETRY_AUTH']);
    await star(false);
    await turnOff();
    const { on, address, delivery } = await view();
    assert.deepEqual([on, address, delivery], [false, store.url, undefined]);
    await star();
    await sleep(6_000);
    assert.equal(store.arrived.length, 1);
  });

  test('off while the sign-in is read sends nothing once it is there', async (t) => {
    const store = await fakeStore(t);
    const { signIn, star, turnOn, turnOff } = await setUp(t, { script: counted });
    signIn.lock();
    await turnOn(store.url);
    await until(() => signIn.reads().length, 1);
    const began = performance.now();
    await star();
    assert.ok(performance.now() - began < 1_000, 'a 1Password that hangs slows no answer down');
    await turnOff();
    signIn.unlock();
    await sleep(1_000);
    assert.deepEqual(store.arrived, []);
  });

  test('another address gets neither the records nor the sign-in of the one before', async (t) => {
    const [old, other] = [await fakeStore(t), await fakeStore(t)];
    const { signIn, star, turnOn, kind } = await setUp(t);
    await turnOn(old.url);
    await until(() => signIn.reads().length, 1);
    await star();
    const next = `Basic ${Buffer.from('other:o2oi_OTHER').toString('base64')}`;
    signIn.set(next);
    await turnOn(other.url);
    await until(kind, 'sent');
    await sleep(1_000);
    assert.deepEqual(old.arrived, []);
    assert.deepEqual(featuresIn(other.arrived), ['counting.on']);
    assert.deepEqual(other.arrived.map(({ headers }) => headers.authorization), [next]);
  });

  test('a file that changes under a running server moves nothing', async (t) => {
    const [store, other] = [await fakeStore(t), await fakeStore(t)];
    const { pages, star, turnOn } = await setUp(t, { script: counted });
    await turnOn(store.url);
    await until(() => featuresIn(store.arrived), ['counting.on']);
    writeFileSync(join(pages.folder('home'), 'telemetry.json'), JSON.stringify({ on: true, address: other.url }));
    await star();
    await until(() => featuresIn(store.arrived), ['counting.on', 'brief.star']);
    assert.deepEqual(other.arrived, []);
  });

  test('only a page sets it, to an address without a sign-in, in a file that only the user reads', async (t) => {
    const { pages, send, turnOn, view } = await setUp(t);
    const file = join(pages.folder('home'), 'telemetry.json');
    const { links } = await view();
    const plain = await fetch(new URL(links.choose.href, await pages.brief('other', workstream('a'))), { method: 'POST', body: '{"on":true,"address":"http://127.0.0.1:9/api/shop"}' });
    assert.deepEqual([plain.status, await plain.text()], [403, 'only the page may set this']);
    for (const [address, reason] of [
      ['', /begin with https/], ['ftp://a.example/api/shop', /begin with https/], ['observe.example/api/shop', /begin with https/],
      ['https://robin:lantern@a.example/api/shop', /no sign-in/], ['https://lantern@a.example/api/shop', /no sign-in/],
      ['https://a.example', /end with \/api\//], ['https://a.example/api/', /end with/], ['https://a.example/api/shop?key=lantern', /end with/], ['https://a.example/web/shop', /end with/],
    ] as const) {
      const said = await turnOn(address, 400);
      assert.match(said, reason, address);
      assert.doesNotMatch(said, /lantern/);
    }
    await send('../../api/telemetry', { on: 'yes' }, 400);
    assert.equal(existsSync(file), false);
    for (const typed of [' http://127.0.0.1:9/api/shop/ ', 'http://127.0.0.1:9/api/shop/v1/logs']) assert.equal((await turnOn(typed)).address, 'http://127.0.0.1:9/api/shop');
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { on: true, address: 'http://127.0.0.1:9/api/shop' });
  });

  test('the sign-in is in no answer and no file', async (t) => {
    const store = await fakeStore(t, (res) => res.writeHead(401).end(SIGN_IN));
    const { pages, send, turnOn, view, kind } = await setUp(t, { script: counted });
    const answers = [await turnOn(store.url)];
    await until(kind, 'refused');
    answers.push(await view(), await send('../../settings'), await send('api/view'));
    const secret = SIGN_IN.slice('Basic '.length);
    for (const text of [secret, 'o2oi_FAKE']) assert.ok(!JSON.stringify(answers).includes(text));
    assert.equal(store.arrived[0].headers.authorization, SIGN_IN);
    const root = join(pages.folder('home'), '..');
    const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
    assert.ok(files.some((file) => file.endsWith('telemetry.json')));
    for (const file of files) assert.ok(!readFileSync(file).includes(secret), file);
  });

  test('a 1Password without the sign-in is not asked for each record, and says what is wrong', async (t) => {
    const store = await fakeStore(t);
    const { signIn, star, turnOn, view, kind } = await setUp(t, { script: counted });
    signIn.set(null);
    await turnOn(store.url);
    await until(kind, 'unreadable');
    const { delivery: { at } } = await view();
    for (const on of [true, false, true]) await star(on);
    assert.equal(signIn.reads().length, 1);
    signIn.set('o2oi_FAKE');
    await turnOn(store.url);
    await until(kind, 'wrongForm');
    assert.ok((await view()).delivery.at >= at);
    assert.deepEqual(store.arrived, []);
    signIn.set(SIGN_IN);
    await turnOn(store.url);
    await until(kind, 'sent');
  });

  test('a sign-in that the store refuses is read again later, and the time of the first failure stays', async (t) => {
    const store = await fakeStore(t, (res) => res.writeHead(store.arrived.at(-1)!.headers.authorization === SIGN_IN ? 200 : 401).end('{}'));
    const { signIn, star, turnOn, view, kind } = await setUp(t, { script: counted, env: { READ_AGAIN_MS: '500' } });
    signIn.set('Basic bm8=');
    await turnOn(store.url);
    await until(kind, 'refused');
    const { delivery: { at } } = await view();
    await star();
    assert.equal(signIn.reads().length, 1, 'not for each record');
    await sleep(600);
    await star(false);
    await until(() => store.arrived.length, 2);
    await sleep(600);
    assert.deepEqual((await view()).delivery, { kind: 'refused', at });
    signIn.set(SIGN_IN);
    await star();
    await until(kind, 'sent');
  });

  for (const [name, reply, delivery] of [
    ['sends the pages elsewhere', (res) => res.writeHead(302, { location: 'http://127.0.0.1:9/' }).end(), { kind: 'moved' }],
    ['does not know the address', (res) => res.writeHead(404).end(), { kind: 'failed', status: 404 }],
    ['drops records', (res) => res.end('{"partialSuccess":{"rejectedLogRecords":"1","errorMessage":"Too old data"}}'), { kind: 'lost' }],
    ['is a login page', (res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Sign in</h1>'), { kind: 'foreign' }],
    ['answers null', (res) => res.end('null'), { kind: 'foreign' }],
    ['ends the connection', (res) => res.destroy(), { kind: 'silent' }],
    ['never answers', () => {}, { kind: 'silent' }],
  ] as [string, (res: ServerResponse) => void, object][]) {
    test(`tells of a store that ${name}`, async (t) => {
      const store = await fakeStore(t, reply);
      const { turnOn, view } = await setUp(t, { script: counted });
      await turnOn(store.url);
      await until(async () => {
        const { at, ...rest } = (await view()).delivery;
        return rest;
      }, delivery);
    });
  }
});

/** The middle of the times that a page and a press need, over `forMs`. */
async function medianOf(t: TestContext, address: string | null, forMs: number) {
  const { send, turnOn } = await setUp(t, { script: counted });
  if (address) await turnOn(address);
  const times: number[] = [];
  const end = Date.now() + forMs;
  for (let on = true; Date.now() < end; on = !on) {
    const began = performance.now();
    await send('');
    await send('api/star', { workstream: 'a', on });
    times.push(performance.now() - began);
    await sleep(20);
  }
  return times.sort((a, b) => a - b)[times.length >> 1];
}

describe('a store that takes nothing slows no answer down', { concurrency: 3 }, () => {
  const TIMED_MS = 3_000;
  const compare = async (t: TestContext, url: string) => {
    const [before, now] = await Promise.all([medianOf(t, null, TIMED_MS), medianOf(t, url, TIMED_MS)]);
    assert.ok(now < before + 300, `${Math.round(now)} ms, and ${Math.round(before)} ms without counting`);
  };

  test('down', async (t) => {
    const gone = await fakeStore(t, (res) => res.destroy());
    await compare(t, gone.url);
    assert.ok(gone.arrived.length > 1, 'it was tried');
    await compare(t, 'http://127.0.0.1:9/api/shop');
  });

  test('silent', async (t) => {
    const store = await fakeStore(t, () => {});
    await compare(t, store.url);
    assert.equal(store.arrived.length, 1);
  });

  test('refuses', async (t) => {
    const store = await fakeStore(t, (res) => void setTimeout(() => res.writeHead(401).end('no'), 500));
    await compare(t, store.url);
    assert.equal(store.arrived.length, 1, 'it pauses after a refusal');
  });
});
