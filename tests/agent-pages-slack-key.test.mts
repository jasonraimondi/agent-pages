import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SlackApp } from '../agent-pages/slack/api.mts';
import { dirId } from '../agent-pages/store.mts';
import { tenantKey, tenantPath } from '../agent-pages/tenant.mts';
import { SHOP } from './fake-linear.mts';
import { answer, fakeSlack, hang, KEY, SCOPES } from './fake-slack.mts';
import { cleanUp, until, workstream } from './page-harness.mts';

const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

async function setUp(t: TestContext) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'slack-key-')));
  cleanUp(t, async () => rmSync(folder, { recursive: true, force: true }));
  const slack = await fakeSlack(t, folder);
  const before = Object.keys(slack.env).map((name) => [name, process.env[name]] as const);
  Object.assign(process.env, slack.env);
  const printed: string[] = [];
  t.mock.method(console, 'error', (line: string) => { printed.push(line); });
  const app = new SlackApp();
  t.after(() => {
    app.stop();
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    assert.doesNotMatch(printed.join('\n'), /FAKE/, 'the key is in the log');
  });
  const checked = async () => {
    app.check();
    await until(() => app.view().kind === 'asking', false);
    return app.view().kind;
  };
  return { folder, slack, app, checked, printed };
}

const no = (error: string, headers = {}) => answer({ ok: false, error }, headers);

test('what came of a check decides whether the next one reads the key again, and what a stop leaves', async (t) => {
  const { slack, app, checked } = await setUp(t);
  const rows: string[] = [];
  const row = async () => {
    const kind = await checked();
    const reads = slack.reads().length;
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 120_000 });
    slack.setKey(KEY);
    slack.fault = null;
    await checked();
    t.mock.timers.reset();
    rows.push(`${kind}: ${slack.reads().length > reads ? 'reads again' : 'same key'}`);
    app.stop();
    assert.equal(app.view().kind, 'unchecked');
  };
  for (const fault of [
    null, answer('<html>', {}, 502), no('internal_error'), answer('', {}, 429), no('token_expired'), no('not_allowed_token_type'),
    no('invalid_auth'), no('access_denied'), no('two_factor_setup_required'), no('org_login_required'), no('some_new_error'), answer({ ok: true }, { 'x-oauth-scopes': 'identify' }),
  ]) {
    slack.fault = fault;
    await row();
  }
  for (const key of ['', 'xoxb-FAKE']) {
    slack.setKey(key);
    await row();
  }
  assert.deepEqual(rows, [
    'works: same key', 'silent: same key', 'down: same key', 'paused: same key', 'expires: reads again', 'wrongKind: reads again',
    'refused: reads again', 'denied: reads again', 'twoFactor: reads again', 'moving: reads again', 'unknown: reads again', 'scopes: reads again',
    'unreadable: reads again', 'wrongKind: reads again',
  ]);
});

test('a check that is stopped in its request says nothing in the log, and the next one begins at once', async (t) => {
  const { slack, app, checked, printed } = await setUp(t);
  slack.fault = hang;
  app.check();
  await until(() => slack.asked.length, 1);
  app.stop();
  slack.fault = null;
  app.check();
  assert.equal(app.view().kind, 'asking');
  await until(() => app.view().kind, 'works');
  assert.deepEqual([printed, slack.reads().length, slack.asked.length], [[], 2, 2]);
  assert.equal(await checked(), 'works');
});

test('a key that comes after a stop is not kept', async (t) => {
  const { slack, app, checked } = await setUp(t);
  slack.lock();
  app.check();
  await until(() => slack.reads().length, 1);
  app.stop();
  slack.unlock();
  await sleep(200);
  assert.equal(app.view().kind, 'unchecked');
  await assert.rejects(app.call('auth.test'), { message: 'unreadable' });
  assert.deepEqual(slack.asked, []);
  assert.equal(await checked(), 'works');
});

test('a stop ends the program of the key, also when that ignores SIGTERM', async (t) => {
  const { folder, app } = await setUp(t);
  const [program, started] = ['own-secret', 'started'].map((name) => join(folder, name));
  writeFileSync(program, `#!/bin/sh\ntrap '' TERM\necho $$ > '${started}'\nwhile :; do /bin/sleep 0.05; done\n`, { mode: 0o755 });
  process.env.AGENT_PAGES_SLACK_SECRET = program;
  app.check();
  await until(() => existsSync(started) && readFileSync(started, 'utf8') !== '', true);
  const pid = Number(readFileSync(started, 'utf8'));
  app.stop();
  cleanUp(t, async () => { try { process.kill(pid, 'SIGKILL'); } catch {} });
  await until(() => isAlive(pid), false);
});

test('a pause counts although the body of the answer never ends', async (t) => {
  const { slack, app, printed } = await setUp(t);
  slack.fault = (res) => {
    res.writeHead(429, { 'retry-after': '40', 'x-oauth-scopes': SCOPES.join(',') });
    res.write('{');
  };
  const start = performance.now();
  app.check();
  while (app.view().kind === 'asking' && performance.now() - start < 15_000) await sleep(50);
  assert.ok(performance.now() - start > 9_000, 'the body has 10 seconds');
  assert.deepEqual([app.view().kind, printed], ['paused', ['slack app: paused, status 429']]);
  assert.equal(app.view().canCheck, false);
});

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  test(`a server that ${signal} ends leaves no program of a key`, async (t) => {
    const { folder, slack } = await setUp(t);
    const [program, started, home] = ['own-secret', 'started', 'home'].map((name) => join(folder, name));
    writeFileSync(program, `#!/bin/sh\ntrap '' TERM INT HUP\necho $$ >> '${started}'\nwhile :; do /bin/sleep 0.05; done\n`, { mode: 0o755 });
    mkdirSync(home);
    writeFileSync(join(home, 'slack.json'), JSON.stringify({ [tenantKey('/projects/shop')]: { on: true } }));
    writeFileSync(join(home, 'linear.json'), JSON.stringify({ [tenantKey('/projects/shop')]: { on: true, teams: [SHOP] } }));
    // Not with `startPages`, which ends whatever the server leaves.
    const server = spawn(process.execPath, [join(import.meta.dirname, '..', 'agent-pages', 'serve.mts')], {
      env: {
        ...process.env, HOME: folder, AI_NOTEBOOK_PATH: folder, AGENT_PAGES_HOME: home, AGENT_PAGES_PORT: '0', AGENT_PAGES_HOST: '127.0.0.1', PATH: '/usr/bin:/bin',
        AGENT_PAGES_SLACK_SECRET: program, AGENT_PAGES_LINEAR_URL: 'http://127.0.0.1:9/', AGENT_PAGES_LINEAR_SECRET: program,
      },
      stdio: 'ignore',
    });
    const ended = once(server, 'exit');
    const pids = () => (existsSync(started) ? readFileSync(started, 'utf8').split('\n').slice(0, -1).map(Number) : []);
    cleanUp(t, async () => {
      for (const pid of [server.pid!, ...pids()]) try { process.kill(pid, 'SIGKILL'); } catch {}
    });
    await until(() => existsSync(join(home, 'server.json')), true);
    const { port, token } = JSON.parse(readFileSync(join(home, 'server.json'), 'utf8'));
    const origin = `http://127.0.0.1:${port}`;
    const at = `${origin}/${token}/`;
    const post = async (path: string, body: object = {}) =>
      assert.equal((await fetch(at + path, { method: 'POST', headers: { origin }, body: JSON.stringify(body) })).status, 200, path);
    const brief = { title: 'Shop', asOf: '2026-01-02T03:04:05Z', summary: 'Fine.', workstreams: [workstream('api')] };
    await post('ea/api/push', { dir: join(folder, 'desk'), tenant: '/projects/shop', brief });
    const shop = tenantPath('/projects/shop');
    await post(`${shop}slack/api/app/check`);
    await post(`${shop}ea/${dirId(join(folder, 'desk'))}/api/tickets/refresh`);
    await until(() => pids().length, 2);
    server.kill(signal);
    await ended;
    await until(() => pids().filter(isAlive), []);
    assert.deepEqual(slack.asked, []);
  });
}
