import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SlackApp } from '../agent-pages/slack/api.mts';
import { answer, fakeSlack, hang, KEY, SCOPES } from './fake-slack.mts';
import { cleanUp, until } from './page-harness.mts';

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

test('a stop ends the program of the key with SIGTERM', async (t) => {
  const { folder, app } = await setUp(t);
  const [program, started, ended] = ['own-secret', 'started', 'ended'].map((name) => join(folder, name));
  writeFileSync(program, `#!/bin/sh\ntrap 'echo > "${ended}"; exit' TERM\necho $$ > '${started}'\nwhile :; do /bin/sleep 0.05; done\n`, { mode: 0o755 });
  process.env.AGENT_PAGES_SLACK_SECRET = program;
  app.check();
  await until(() => existsSync(started) && readFileSync(started, 'utf8') !== '', true);
  const pid = Number(readFileSync(started, 'utf8'));
  app.stop();
  await until(() => isAlive(pid), false);
  assert.ok(existsSync(ended));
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
