import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import * as Effect from 'effect/Effect';
import { setStar, starsOf } from '../agent-pages/ea/stars.ts';
import { Linear } from '../agent-pages/linear.ts';
import { Inbox } from '../agent-pages/slack/server.ts';
import { chooseBuilders } from '../agent-pages/src/helpers/builders.ts';
import { saveYes, takeYesBack } from '../agent-pages/src/helpers/consent.ts';
import { saveTenantOrder } from '../agent-pages/tenant-order.ts';
import { tenantKey, tenantPath } from '../agent-pages/tenant.ts';
import { questions, startPages, workstream } from './page-harness.ts';

const ask = (id: string, question = `${id}?`) => ({ id, question, options: [{ label: 'Yes', recommended: true }, { label: 'No' }] });
const card = (...asked: object[]) => workstream('shop', { questions: asked.length ? asked : [ask('gate'), ask('roof')] });
const refusalOf = (path: string) => new RegExp(`cannot read ${path.replaceAll('.', '\\.')}: .+\\. Nothing was changed\\. Repair that file, then try again`);

async function setUp(t: TestContext) {
  const pages = await startPages(t);
  const tenant = pages.repository('shop');
  const push = (...workstreams: object[]) => pages.briefIn(tenant, 'desk', ...workstreams);
  const url = await push(card());
  const dir = pages.folder('desk');
  const home = join(dir, '..', 'home');
  const file = (name: string) => join(dir, name);
  const read = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'));
  const at = async (base: string, path: string, body?: object) => {
    const res = await fetch(new URL(path, base), body && { method: 'POST', headers: { origin: new URL(url).origin }, body: JSON.stringify(body) });
    return { status: res.status, text: await res.text() };
  };
  const brief = () => readdirSync(file('briefs')).length;
  const send = (path: string, body: object = {}) => at(url, `api/${path}`, { brief: brief(), ...body });
  const ok = async (path: string, body?: object) => {
    const { status, text } = await send(path, body);
    assert.equal(status, 200, text);
  };
  return {
    pages, tenant, push, url, dir, home, file, read, at, send, ok,
    root: url.replace(/t\/.*$/, ''),
    save: (id: string, pick: string, notes = '') => ok('draft', { key: `shop/${id}`, picked: [pick], notes }),
    view: async () => JSON.parse((await at(url, 'api/view')).text),
    submissions: () => readdirSync(file('submissions')).filter((name) => name.endsWith('.json')).map((name) => read(`submissions/${name}`).submission),
    run: (...args: string[]) => new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      execFile(process.execPath, [join(import.meta.dirname, '..', 'agent-pages', 'ea', 'cli.ts'), ...args], {
        cwd: tenant,
        env: { ...process.env, HOME: pages.userHome, AGENT_PAGES_HOME: home, EA_HANDOVER: '', HC_TERMINAL_ID: '', PATH: `${join(home, '..')}:${process.env.PATH}` },
      }, (err, stdout, stderr) => resolve({ code: err ? Number(err.code) : 0, stdout, stderr }));
    }),
  };
}

describe('a saved file that cannot be read', { concurrency: 3 }, () => {
  test('of a desk refuses every save, stays as it is, and leaves the other desks alone', async (t) => {
    const { pages, url, file, save, send, at, view, run, dir, root } = await setUp(t);
    await save('gate', 'No', 'my long note');
    const whole = readFileSync(file('desk.json'), 'utf8');
    for (const damaged of [whole.slice(0, 40), '', '[]', 'null']) {
      writeFileSync(file('desk.json'), damaged);
      for (const [path, body] of [
        ['draft', { key: 'shop/roof', picked: ['Yes'], notes: '' }], ['note', { notes: 'All' }], ['submit', {}], ['dismiss', { id: 'x' }],
      ] as const) {
        const { status, text } = await send(path, body);
        assert.equal(status, 409, `${path} on ${damaged}: ${text}`);
        assert.match(text, refusalOf(file('desk.json')));
      }
      const pushed = await at(root, 'ea/api/push', { dir, brief: { title: 'Desk', asOf: '2026-01-02T03:04:05Z', summary: 'Fine.', workstreams: [card()] } });
      assert.match(pushed.text, refusalOf(file('desk.json')));
      assert.equal(readdirSync(file('briefs')).length, 1);
      assert.equal(readFileSync(file('desk.json'), 'utf8'), damaged);
    }
    assert.equal(existsSync(file('submissions')), false);
    const shown = await at(url, 'api/view');
    assert.equal(shown.status, 409);
    assert.match(shown.text, refusalOf(file('desk.json')));
    const next = await run('next', dir);
    assert.equal(next.code, 1);
    assert.match(next.stderr, refusalOf(file('desk.json')));

    const other = await pages.brief('other', card());
    assert.equal((await at(other, 'api/draft', { brief: 1, key: 'shop/gate', picked: ['Yes'], notes: '' })).status, 200);

    writeFileSync(file('desk.json'), whole);
    await save('roof', 'Yes');
    assert.deepEqual(Object.keys((await view()).drafts), ['shop/gate', 'shop/roof']);
  });

  test('for the list of desks refuses what would write it, and every other page goes on', async (t) => {
    const { pages, url, dir, home, root, at, run, ok } = await setUp(t);
    const harbour = pages.repository('harbour');
    await pages.round('menu', questions('q'), harbour);
    await ok('note', { notes: 'for all' });
    await ok('submit');
    const list = join(home, 'desks.json');
    const whole = readFileSync(list, 'utf8');
    const damaged = whole.slice(0, 50);
    writeFileSync(list, damaged);

    const pushed = await at(root, 'ea/api/push', { dir: join(dir, '..', 'second'), brief: { title: 'Second', asOf: '2026-01-02T03:04:05Z', summary: 'Fine.', workstreams: [] } });
    assert.equal(pushed.status, 409);
    assert.match(pushed.text, refusalOf(list));
    const first = await at(root, `${tenantPath(harbour)}ea/new-${tenantKey(harbour)}/api/message`, { key: 'first-message', text: 'Hello', mode: 'auto' });
    assert.match(first.text, refusalOf(list));
    assert.equal(existsSync(join(pages.notebook, '_bulk')), false, 'no desk that nobody can find');
    for (const path of ['', 'api/view']) assert.match((await at(url, path)).text, refusalOf(list));
    for (const path of ['api/tenants', `${tenantPath(harbour)}api/pages`, `${tenantPath(harbour)}api/sessions`]) assert.equal((await at(root, path)).status, 200, path);
    const listed = await run('list');
    assert.equal(listed.code, 1);
    assert.match(listed.stderr, refusalOf(list));
    assert.equal((await run('next', dir)).code, 0);
    assert.equal(JSON.parse((await run('wait', dir, '--timeout', '0')).stdout).notes, 'for all');
    assert.equal(readFileSync(list, 'utf8'), damaged);

    writeFileSync(list, whole);
    assert.equal((await at(url, 'api/view')).status, 200);
  });

  test('with what he put off or starred stays as it is', async (t) => {
    const { file, send, ok } = await setUp(t);
    await ok('later', { key: 'shop/gate', on: true });
    await ok('star', { workstream: 'shop', on: true });
    for (const [name, path, body] of [
      ['later.json', 'later', { key: 'shop/roof', on: true }], ['stars.json', 'star', { workstream: 'shop', on: false }],
    ] as const) {
      const damaged = readFileSync(file(name), 'utf8').slice(0, 15);
      writeFileSync(file(name), damaged);
      const { status, text } = await send(path, body);
      assert.equal(status, 409);
      assert.match(text, refusalOf(file(name)));
      assert.equal(readFileSync(file(name), 'utf8'), damaged);
    }
    await ok('draft', { key: 'shop/gate', picked: ['Yes'], notes: '' });
    await ok('submit');
  });
});

test('a damaged file of settings is not written over', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ea-faults-'));
  const before = process.env.AGENT_PAGES_HOME;
  process.env.AGENT_PAGES_HOME = home;
  t.after(() => {
    if (before === undefined) delete process.env.AGENT_PAGES_HOME;
    else process.env.AGENT_PAGES_HOME = before;
    rmSync(home, { recursive: true, force: true });
  });
  const shop = '/projects/shop';
  const linear = new Linear(() => {});
  const writers: [string, () => unknown][] = [
    ['slack.json', () => new Inbox(() => {}, () => [shop]).choose(tenantKey(shop), true)],
    ['linear.json', () => linear.choose(tenantKey(shop), { on: false, isLocal: true })],
    ['tenant-order.json', () => saveTenantOrder(['a', 'b'])],
    ['builders.json', () => chooseBuilders(tenantKey(shop), 2)],
    ['vendors.json', () => Effect.runPromise(saveYes(tenantKey(shop), 'openai', { desk: home, submission: 1, at: '2026-01-02T03:04:05Z' }, '2026-01-02T03:04:05Z'))],
    ['stars.json', () => setStar(home, 'shop', true)],
  ];
  for (const [name, write] of writers) {
    const path = join(home, name);
    await write();
    assert.ok(existsSync(path), `${name} begins without a file`);
    writeFileSync(path, '{"atlas": ');
    await assert.rejects(async () => write(), refusalOf(path));
    assert.equal(readFileSync(path, 'utf8'), '{"atlas": ');
  }
  await assert.rejects(Effect.runPromise(takeYesBack(tenantKey(shop), 'openai')), refusalOf(join(home, 'vendors.json')));
  assert.deepEqual(starsOf(home), [], 'a look goes on');
});

describe('a server that stopped between the submission and the desk', { concurrency: 3 }, () => {
  /** Puts the desk back to what it was before `act`, as `change` leaves it. */
  const cutOff = async ({ file, read }: Awaited<ReturnType<typeof setUp>>, act: () => Promise<unknown>, change = (desk: any) => desk) => {
    const desk = read('desk.json');
    await act();
    writeFileSync(file('desk.json'), JSON.stringify(change(desk)));
  };
  const nothing = { status: 400, text: 'nothing to submit' };

  test('sends nothing twice', async (t) => {
    const desk = await setUp(t);
    const { save, send, ok, view, submissions, run, dir } = desk;
    await save('gate', 'No', 'my note');
    await ok('note', { notes: 'for all' });
    await cutOff(desk, () => ok('submit', { key: 'submit-key-1' }));

    const { drafts, sent, notes } = await view();
    assert.deepEqual([drafts, notes], [{}, '']);
    const [{ submittedAt }] = submissions();
    assert.deepEqual(sent, { 'shop/gate': { picked: ['No'], notes: 'my note', at: submittedAt } });
    await ok('submit', { key: 'submit-key-1' });
    assert.deepEqual(await send('submit', { key: 'submit-key-2' }), nothing);
    await save('roof', 'Yes');
    await ok('submit', { key: 'submit-key-3' });
    assert.deepEqual(submissions().map((s) => [s.notes, s.workstreams[0].answers.map(({ id }: { id: string }) => id)]), [['for all', ['gate']], ['', ['roof']]]);
    assert.equal(JSON.parse((await run('wait', dir, '--timeout', '0')).stdout).n, 1);
  });

  test('keeps what he typed after it', async (t) => {
    const desk = await setUp(t);
    const { save, ok, view, submissions } = desk;
    await save('gate', 'No', 'first');
    await save('roof', 'Yes');
    await ok('note', { notes: 'for all' });
    await cutOff(desk, () => ok('submit'), (saved) => ({
      ...saved, notes: 'for all, and more', drafts: { ...saved.drafts, 'shop/gate': { picked: ['No'], notes: 'first, and more' } },
    }));
    const { drafts, notes } = await view();
    assert.deepEqual([drafts, notes], [{ 'shop/gate': { picked: ['No'], notes: 'first, and more' } }, 'for all, and more']);
    await ok('submit');
    assert.deepEqual(submissions()[1].workstreams[0].answers.map(({ id, notes }: any) => [id, notes]), [['gate', 'first, and more']]);
  });

  test('sends a note alone only once', async (t) => {
    const desk = await setUp(t);
    const { send, ok } = desk;
    await ok('note', { notes: 'for all' });
    await cutOff(desk, () => ok('submit'));
    assert.deepEqual(await send('submit'), nothing);
  });

  test('sends nothing twice when a brief came before Submit', async (t) => {
    const desk = await setUp(t);
    const { save, push, send, ok } = desk;
    await save('gate', 'No');
    await push({ ...card(), headline: 'It still waits.' });
    await cutOff(desk, () => ok('submit'));
    assert.deepEqual(await send('submit'), nothing);
  });

  test('sends nothing twice when a message, or a submission that cannot be read, came after it', async (t) => {
    const desk = await setUp(t);
    const { save, send, ok, file } = desk;
    await save('gate', 'No');
    await cutOff(desk, () => ok('submit'));
    await ok('message', { key: 'message-key-1', workstream: 'shop', text: 'Hello', mode: 'auto' });
    writeFileSync(file('submissions/3.json'), '{');
    assert.deepEqual(await send('submit'), nothing);
  });

  test('sends nothing twice after a clock that went back', async (t) => {
    const desk = await setUp(t);
    const { save, send, ok, read, file } = desk;
    await save('gate', 'No');
    await ok('submit');
    const { sent, ...rest } = read('desk.json');
    sent['shop/gate'].at = '2100-01-01T00:00:00.000Z';
    writeFileSync(file('desk.json'), JSON.stringify({ ...rest, sent }));
    await save('roof', 'Yes');
    await cutOff(desk, () => ok('submit'));
    assert.deepEqual(await send('submit'), nothing);
  });

  test('does not hide the desk when the brief of that submission cannot be read', async (t) => {
    const desk = await setUp(t);
    const { save, push, ok, read, file, view } = desk;
    await save('gate', 'No');
    await cutOff(desk, () => ok('submit'));
    const cut = read('desk.json');
    await push(card());
    writeFileSync(file('desk.json'), JSON.stringify(cut));
    writeFileSync(file('briefs/1.json'), '{');
    assert.deepEqual(Object.keys((await view()).drafts), ['shop/gate']);
  });

  test('is not seen on a desk from an older version, nor in an answer that he opened again', async (t) => {
    const { save, ok, read, file, view } = await setUp(t);
    await save('gate', 'No');
    await ok('note', { notes: 'go on' });
    await ok('submit');
    await save('gate', 'No');
    await ok('note', { notes: 'go on' });
    const { submitted: _, ...older } = read('desk.json');
    for (const desk of [read('desk.json'), { ...older, sent: {} }]) {
      writeFileSync(file('desk.json'), JSON.stringify(desk));
      const { drafts, notes } = await view();
      assert.deepEqual([Object.keys(drafts), notes], [['shop/gate'], 'go on']);
    }
  });
});

test('a submission that cannot be read is not claimed, holds back no news, and reaches one wait once it is whole', async (t) => {
  const { save, ok, run, dir, file } = await setUp(t);
  await save('gate', 'No');
  await ok('submit');
  await save('roof', 'Yes');
  await ok('submit');
  const path = file('submissions/1.json');
  const whole = readFileSync(path, 'utf8');
  const wait = (seconds = '0') => run('wait', dir, '--timeout', seconds);
  writeFileSync(path, whole.slice(0, 30));
  assert.equal(JSON.parse((await wait()).stdout).n, 2);
  for (const damaged of [whole.slice(0, 30), '{"brief":1,"submission":{}}']) {
    writeFileSync(path, damaged);
    const { code, stdout, stderr } = await wait('2');
    assert.deepEqual([code, stdout], [2, ''], stderr);
    assert.equal(stderr.match(new RegExp(refusalOf(path), 'g'))?.length, 1, `one line for all looks: ${stderr}`);
    assert.equal(existsSync(file('submissions/1.delivered')), false);
  }
  const { stdout } = await run('next', dir);
  assert.ok(stdout.includes(`do repair submission 1, which cannot be read, so no wait claims it: ${path}.`), stdout);
  assert.doesNotMatch(stdout, /do read/);
  await ok('parallel', { on: true });
  assert.deepEqual(JSON.parse((await wait('10')).stdout).parallel, { on: true });

  writeFileSync(path, whole);
  const racers = await Promise.all([wait(), wait(), wait()]);
  assert.deepEqual(racers.flatMap(({ stdout }) => (stdout ? [JSON.parse(stdout).n] : [])), [1]);
});
