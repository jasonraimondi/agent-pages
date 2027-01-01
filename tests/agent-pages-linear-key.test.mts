import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Linear } from '../agent-pages/linear.mts';
import { fakeLinear, KEY, SHOP, status } from './fake-linear.mts';
import { until } from './page-harness.mts';

/** Linear on for a shop with one team, and how often the key and Linear were asked for since the last look. */
async function setUp(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'linear-key-'));
  const fake = await fakeLinear(t, join(home, 'linear'));
  const names = ['AGENT_PAGES_HOME', 'AGENT_PAGES_LINEAR_URL', 'AGENT_PAGES_LINEAR_SECRET'];
  const before = names.map((name) => process.env[name]);
  const { NODE_OPTIONS: _, ...env } = fake.env;
  Object.assign(process.env, env, { AGENT_PAGES_HOME: home });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-05-04T12:00:00Z') });
  const printed: string[] = [];
  t.mock.method(console, 'error', (line: string) => { printed.push(line); });
  t.after(() => {
    names.forEach((name, i) => {
      if (before[i] === undefined) delete process.env[name];
      else process.env[name] = before[i];
    });
    rmSync(home, { recursive: true, force: true });
  });
  let seen = { key: 0, linear: 0 };
  const linear = new Linear(() => {});
  return {
    fake, linear, printed,
    later: (ms: number) => t.mock.timers.setTime(Date.now() + ms),
    asks() {
      const now = { key: fake.keyCalls().length, linear: fake.asked.length };
      const since = [now.key - seen.key, now.linear - seen.linear];
      seen = now;
      return since;
    },
    async turnOn() {
      await linear.choose('shop', { on: true });
      await linear.loadTeams('shop');
      await linear.choose('shop', { team: SHOP.id, isPicked: true });
    },
    /** Asks as a page does, and gives what it gets once no read runs. */
    async read(of = linear) {
      of.tickets('shop', 'page', { refresh: true });
      await until(() => of.tickets('shop', 'page').isReading, false);
      return of.tickets('shop', 'page');
    },
  };
}

test('the key is read once, and again only for a server that takes over, a refusal and "Check again"', async (t) => {
  const { fake, linear, asks, turnOn, read, later } = await setUp(t);
  linear.settings('shop');
  linear.tickets('shop', 'page');
  assert.deepEqual(asks(), [0, 0], 'Linear is off');
  await turnOn();
  assert.match(fake.keyCalls()[0], /^OP_CACHE=false$/m, 'with its cache on, op leaves a process behind');
  await read();
  later(60_000);
  await read();
  await linear.choose('atlas', { on: true });
  assert.deepEqual(asks(), [1, 3]);
  const next = new Linear(() => {});
  next.settings('shop');
  assert.deepEqual(asks(), [0, 0], 'a server that starts reads none');
  await read(next);
  later(60_000);
  await read(next);
  assert.deepEqual(asks(), [1, 2]);
  fake.fail(status(503));
  later(60_000);
  await read();
  assert.deepEqual(asks(), [0, 1], 'no answer says nothing about the key');
  fake.fail(status(401));
  later(60_000);
  assert.deepEqual((await read()).problem, { kind: 'refused' });
  assert.deepEqual(asks(), [1, 2]);
  later(24 * 60 * 60_000);
  await read();
  await linear.loadTeams('shop');
  await linear.choose('atlas', { on: true });
  assert.deepEqual(asks(), [0, 0], 'a refused key rests');
  await linear.check();
  assert.deepEqual(asks(), [1, 0]);
});

test('requests at the same moment read the key at most once each, and then never again', async (t) => {
  const { linear, asks, turnOn, read, later } = await setUp(t);
  await Promise.all(['shop', 'atlas'].map((tenant) => linear.choose(tenant, { on: true })));
  assert.ok(asks()[0] <= 2);
  await turnOn();
  assert.equal(asks()[0], 0);
  const next = new Linear(() => {});
  await Promise.all([next.loadTeams('shop'), read(next)]);
  assert.ok(asks()[0] <= 2);
  later(60_000);
  await Promise.all([next.loadTeams('shop'), read(next)]);
  assert.deepEqual(asks(), [0, 2]);
});

test('a program that hangs is ended after 10 seconds, also when it ignores SIGTERM, and is not started again by itself', async (t) => {
  const { fake, linear, asks, turnOn, read, later } = await setUp(t);
  await turnOn();
  asks();
  const next = new Linear(() => {});
  writeFileSync(fake.env.AGENT_PAGES_LINEAR_SECRET, '#!/bin/sh\ntrap "" TERM\ni=0\nwhile [ $i -lt 400 ]; do sleep 0.05; i=$((i+1)); done\n');
  const start = performance.now();
  next.tickets('shop', 'page');
  while (next.tickets('shop', 'page').isReading) await new Promise((resolve) => setTimeout(resolve, 20));
  const took = performance.now() - start;
  assert.ok(took > 9_000 && took < 14_000, `${took} ms`);
  writeFileSync(fake.env.AGENT_PAGES_LINEAR_SECRET, `#!/bin/sh\necho 'args: again' >> '${join(fake.env.AGENT_PAGES_LINEAR_SECRET, '..', 'calls')}'\n`);
  later(60 * 60_000);
  assert.deepEqual((await read(next)).problem, { kind: 'unreadable' });
  await next.loadTeams('shop');
  assert.deepEqual(asks(), [0, 0]);
  assert.equal(linear.settings('shop').problem, null, 'the key in memory of another server still works');
});

test('an answer that is cut off is no answer: the list before it stays, and the next one counts', async (t) => {
  const { fake, asks, printed, turnOn, read, later } = await setUp(t);
  await turnOn();
  const numbers = (list: Awaited<ReturnType<typeof read>>) => list.tickets?.map(({ number }) => number);
  const before = numbers(await read());
  assert.equal(before?.length, 3);
  asks();
  for (const cutOff of [
    (res: any) => { res.writeHead(200, { 'content-length': 500 }); res.write('{"data":{"viewer":'); setTimeout(() => res.destroy(), 20); },
    status(200, '{"data":{"viewer":{"assignedIssues":{"nodes":[]'),
  ]) {
    later(60 * 60_000);
    fake.fail(cutOff);
    const list = await read();
    assert.deepEqual([list.problem?.kind, numbers(list)], ['silent', before]);
    assert.deepEqual(asks(), [0, 1]);
  }
  assert.deepEqual(printed, ['linear: no answer', 'linear: silent, status 200']);
  assert.ok(!printed.join().includes(KEY));
  fake.fail(null);
  later(60 * 60_000);
  assert.equal((await read()).problem, null);
});

test('only an error that Linear names has the query sent again without the named tickets', async (t) => {
  const { fake, linear, asks, turnOn, later } = await setUp(t);
  await turnOn();
  for (const [fault, kind, calls] of [
    [status(503), 'silent', [0, 1]],
    [status(429), 'paused', [0, 1]],
    [status(401), 'refused', [1, 2]],
  ] as const) {
    later(60 * 60_000);
    fake.fail(fault);
    asks();
    linear.tickets('shop', 'page', { refresh: true, linked: ['SHOP-88'] });
    await until(() => linear.tickets('shop', 'page').isReading, false);
    assert.deepEqual([linear.settings('shop').problem?.kind, asks()], [kind, calls]);
  }
});

test('teams that load end a failure to answer, and a failure to load them is one', async (t) => {
  const { fake, linear, turnOn } = await setUp(t);
  await turnOn();
  fake.fail(status(503));
  await linear.loadTeams('shop');
  assert.equal(linear.settings('shop').problem?.kind, 'silent');
  fake.fail(null);
  await linear.loadTeams('shop');
  assert.equal(linear.settings('shop').problem, null);
});
