import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { shownHref } from '../agent-pages/shown.mts';
import { dirId } from '../agent-pages/store.mts';
import { cleanUp, startPages, terminal, until } from './page-harness.mts';

const ask = (id: string) => ({ id, header: id, question: `${id}?`, options: [{ label: 'Yes', recommended: true }, { label: 'No' }] });
const refusalOf = (path: string) => new RegExp(`cannot read ${path.replaceAll('.', '\\.')}: .+\\. Nothing was changed\\. Repair that file, then try again`);

async function setUp(t: TestContext) {
  const pages = await startPages(t);
  const tenant = pages.repository('shop');
  const push = (name: string, id = 'gate') => pages.round(name, { questions: [ask(id)] }, tenant);
  const url = new URL(await push('menu'));
  const dir = pages.folder('menu');
  const session = dirId(dir);
  const home = join(dir, '..', 'home');
  const at = async (path: string, body?: object) => {
    const res = await fetch(new URL(path, url), body && { method: 'POST', body: JSON.stringify({ session, round: 1, ...body }) });
    return { status: res.status, text: await res.text() };
  };
  const refuses = async (damaged: string, path: string, body?: object) => {
    const { status, text } = await at(path, body);
    assert.equal(status, 500, `${path}: ${text}`);
    assert.match(text, refusalOf(damaged), path);
  };
  return {
    pages, tenant, push, dir, session, home, at, refuses,
    save: (pick: string, notes: string) => at('api/draft', { id: 'gate', selected: [pick], notes }),
    run: (env: Record<string, string>, ...args: string[]) => new Promise<{ code: number; stderr: string }>((resolve) => {
      execFile(process.execPath, [join(import.meta.dirname, '..', 'agent-pages', 'grill', 'cli.mts'), ...args], {
        cwd: tenant,
        env: { ...process.env, HOME: pages.userHome, AGENT_PAGES_HOME: home, HC_TERMINAL_ID: '', PATH: `${join(home, '..')}:${process.env.PATH}`, ...env },
      }, (err, _, stderr) => resolve({ code: err ? Number(err.code) : 0, stderr }));
    }),
  };
}

describe('a saved file that cannot be read', { concurrency: 3 }, () => {
  test('for the list of sessions refuses what would write it, and the other pages go on', async (t) => {
    const { pages, tenant, push, dir, session, home, at, refuses, save, run } = await setUp(t);
    await push('second');
    await pages.briefIn(tenant, 'desk', { id: 'shop', name: 'Shop', status: 'on-track', headline: 'Fine.' });
    const list = join(home, 'sessions.json');
    const whole = readFileSync(list, 'utf8');
    for (const damaged of [whole.slice(0, 50), '', '{}', 'null']) {
      writeFileSync(list, damaged);
      await refuses(list, 'api/push', { dir: join(dir, '..', 'third'), round: { questions: [ask('roof')] } });
      assert.equal(existsSync(join(dir, '..', 'third', 'rounds')), false);
      for (const [path, body] of [
        ['api/draft', { id: 'gate', selected: ['No'], notes: '' }], ['api/submit', {}], ['api/move', { group: 'done' }], ['api/dismiss', {}], ['api/done', {}],
      ] as const) await refuses(list, path, body);
      for (const path of ['api/sessions', `api/session?id=${session}`]) await refuses(list, path);
      assert.equal(readFileSync(list, 'utf8'), damaged);
    }
    for (const path of ['api/pages', '../../api/tenants', 'ea/']) assert.equal((await at(path)).status, 200, path);
    const listed = await run({}, 'list');
    assert.equal(listed.code, 1);
    assert.match(listed.stderr, refusalOf(list));

    writeFileSync(list, whole);
    assert.equal((await save('No', 'my note')).status, 200);
    assert.deepEqual(JSON.parse((await at('api/sessions')).text).map(({ topic }: { topic: string }) => topic).sort(), ['menu', 'second']);
  });

  test('for the list of sessions ends no server and hides no HTML file of a brief', async (t) => {
    const { pages, tenant, home } = await setUp(t);
    const desk = await pages.briefIn(tenant, 'desk', { id: 'shop', name: 'Shop', status: 'on-track', headline: 'Fine.', sessions: [{ name: 'Helper', terminal: 't5' }] });
    const dir = pages.folder('desk');
    const name = 'ab.html';
    mkdirSync(join(dir, 'pictures'), { recursive: true });
    writeFileSync(join(dir, 'pictures', name), '<p>Plan</p>');
    writeFileSync(join(home, 'sessions.json'), '[');

    const shown = await fetch(new URL(shownHref(new URL(desk).pathname.split('/')[1], dirId(dir), name), desk));
    assert.deepEqual([shown.status, await shown.text()], [200, '<p>Plan</p>']);

    const stop = new AbortController();
    t.after(() => stop.abort());
    const reader = (await fetch(`${desk}events`, { signal: stop.signal })).body!.getReader();
    let heard = '';
    const reading = (async () => { for (let part = await reader.read(); !part.done; part = await reader.read()) heard += Buffer.from(part.value); })();
    reading.catch(() => {});
    pages.herdr.snapshot(terminal('t5', tenant, null));
    await until(() => heard.includes('"kind":"live"'), true);
    assert.equal((await fetch(`${desk}api/view`)).status, 200, 'the server still runs');
  });

  test('for the list of sessions does not keep a server from starting', async (t) => {
    const { dir, run } = await setUp(t);
    const other = join(dir, '..', 'other-home');
    const list = join(other, 'sessions.json');
    mkdirSync(other);
    writeFileSync(list, '[');
    const runThere = (...args: string[]) => run({ AGENT_PAGES_HOME: other, AGENT_PAGES_HOST: '127.0.0.1', AGENT_PAGES_URL: '', AGENT_PAGES_PORT: '0' }, ...args);
    cleanUp(t, async () => { await runThere('stop'); });
    const round = join(dir, '..', 'round.json');
    writeFileSync(round, JSON.stringify({ questions: [ask('roof')] }));
    const refused = await runThere('round', join(dir, '..', 'third'), round);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, refusalOf(list), 'the server started and answers');
    assert.ok(existsSync(join(other, 'server.json')));
    assert.equal(readFileSync(list, 'utf8'), '[');
  });

  test('of a round refuses every save, stays as it is, and leaves the other grills alone', async (t) => {
    const { push, dir, session, refuses, save, at, run } = await setUp(t);
    await save('No', 'my long note');
    await push('second');
    const path = join(dir, 'rounds', '1.json');
    const whole = readFileSync(path, 'utf8');
    for (const damaged of [whole.slice(0, 80), '', '{}']) {
      writeFileSync(path, damaged);
      for (const [to, body] of [
        ['api/draft', { id: 'gate', selected: ['Yes'], notes: '' }], ['api/round-note', { notes: 'All' }], ['api/submit', {}],
        ['api/submit', { key: 'submit-key' }], ['api/abort', {}], ['api/push', { dir, round: { questions: [ask('roof')] } }],
      ] as const) await refuses(path, to, body);
      assert.equal(readFileSync(path, 'utf8'), damaged);
    }
    const waited = await run({}, 'wait', dir, '--timeout', '0');
    assert.equal(waited.code, 1);
    assert.match(waited.stderr, refusalOf(path));
    assert.equal(existsSync(join(dir, 'rounds', '1.delivered')), false);
    assert.equal(JSON.parse((await at('api/sessions')).text).length, 2);
    assert.equal((await at('api/draft', { session: dirId(join(dir, '..', 'second')), id: 'gate', selected: ['Yes'], notes: '' })).status, 200);
    assert.deepEqual(await at('api/draft', { round: 7, id: 'gate', selected: [], notes: '' }), { status: 404, text: 'no round 7' });

    writeFileSync(path, whole);
    const [round] = JSON.parse((await at(`api/session?id=${session}`)).text).rounds;
    assert.equal(round.questions[0].draft.notes, 'my long note');
  });
});
