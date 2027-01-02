import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { parseBrief } from '../agent-pages/ea/brief.ts';
import { readHandover, settle, writeHandover } from '../agent-pages/ea/handover.ts';
import { makeTicket, moveOnPage } from '../agent-pages/local-tickets.ts';
import { dirId } from '../agent-pages/store.ts';
import { tenantKey } from '../agent-pages/tenant.ts';
import { liveWaiters } from '../agent-pages/waiter.ts';
import { setUp } from './ea-harness.ts';
import { until, within } from './page-harness.ts';

const cliOf = (page: string) => join(import.meta.dirname, '..', 'agent-pages', page, 'cli.ts');
const MINUTE = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);

/** A folder for desks and grills, and the environment of an agent in the terminal `t5`. This process stands in for that agent. */
function shop(t: TestContext) {
  const { root, tenant } = setUp(t);
  const env = {
    ...process.env, HC_TERMINAL_ID: '', REX_BLOCK: 't5', EA_HANDOVER: '', HC_TERMINAL_SOCKET: '',
    AI_AGENT: 'claude-code_2-1-0_agent', CLAUDE_PID: String(process.pid), ANTIGRAVITY_CONVERSATION_ID: '', CODEX_THREAD_ID: '',
  };
  return { root, tenant, env };
}
type Shop = ReturnType<typeof shop>;

/** Whole at once, because a `wait` can look at any moment. */
function write(path: string, value: unknown) {
  writeFileSync(`${path}.new`, JSON.stringify(value));
  renameSync(`${path}.new`, path);
}

/** Writes a file that changed a minute ago, because a `wait` holds a fresh change back. */
function writeRested(path: string, value: unknown) {
  write(path, value);
  utimesSync(path, ago(MINUTE), ago(MINUTE));
}

function deskIn({ root }: Shop, name: string, tickets: string[] = []): string {
  const dir = join(root, name);
  for (const folder of ['briefs', 'submissions']) mkdirSync(join(dir, folder), { recursive: true });
  writeRested(join(dir, 'briefs', '1.json'), parseBrief({
    title: 'Shop', asOf: '2026-01-02T03:04:05Z', summary: 'Fine.', workstreams: [{ id: 'api', name: 'API', status: 'on-track', headline: 'Fine.', tickets }],
  }));
  return dir;
}

function grillIn({ root }: Shop, name: string): string {
  const dir = join(root, name);
  mkdirSync(join(dir, 'rounds'), { recursive: true });
  return dir;
}

const roundOf = (status: string, more: object = {}) => ({ n: 1, title: 'Names', status, notes: 'Short.', questions: [], settled: [], delivered: false, ...more });
const submit = (dir: string, notes = 'Yes.') => write(join(dir, 'submissions', '1.json'), { brief: 1, submission: { submittedAt: '2026-01-02T03:04:05Z', notes, workstreams: [] } });
const me = () => ({ pid: process.pid, at: new Date().toISOString(), terminal: 't5' });
const asked = () => ({ h: 1, from: me(), own: true, tokens: 250_000, askedAt: '2026-01-02T03:04:05Z' });

type News = {
  page: 'ea' | 'grill';
  env?: object;
  /** Puts the news there and gives the folder to wait on. */
  put(at: Shop, name: string): string;
  /** The file that says that the news was taken. */
  taken: string;
  code: number;
  printed: object;
  /** Lets the news come while the wait runs. */
  later?(dir: string): void;
  /** A wait looks for this one before it takes the desk, and so before it has something to say when it is stopped. */
  isFirst?: true;
};

/** Everything that a `wait` takes, so that no other prints it. */
const check = { kind: 'checks', workstream: 'api', url: 'https://github.com/o/r/pull/7', commit: 'a'.repeat(40), result: 'green', passed: 1, failed: 0, skipped: 0, at: new Date().toISOString() };
const quiet = { kind: 'quiet', helper: 'a1b2', since: '2026-01-02T03:04:05.000Z', tasks: [] };
/** Lets the repository of a desk ask, and puts news in the desk. */
function notice({ tenant }: Shop, dir: string, ...news: object[]) {
  const home = process.env.AGENT_PAGES_HOME!;
  const desks = join(home, 'desks.json');
  write(desks, { ...(existsSync(desks) && JSON.parse(readFileSync(desks, 'utf8'))), [dirId(dir)]: { dir, tenant } });
  write(join(home, 'waits.json'), [tenantKey(tenant)]);
  write(join(dir, 'news.json'), news);
}
const NEWS: Record<string, News> = {
  'a submission': {
    page: 'ea', taken: 'submissions/1.delivered', code: 0, printed: { n: 1, brief: 1, submittedAt: '2026-01-02T03:04:05Z', notes: 'Yes.', workstreams: [] },
    put(at, name) {
      const dir = deskIn(at, name);
      submit(dir);
      return dir;
    },
  },
  'the switch for parallel work': {
    page: 'ea', taken: 'parallel.told.json', code: 0, printed: { parallel: { on: true } },
    put(at, name) {
      const dir = deskIn(at, name);
      write(join(dir, 'parallel.json'), { on: true });
      return dir;
    },
  },
  'pull checks': {
    page: 'ea', taken: 'news.told.json', code: 0, printed: { news: [check] },
    put(at, name) {
      const dir = deskIn(at, name);
      const path = join(dir, 'briefs', '1.json');
      const brief = JSON.parse(readFileSync(path, 'utf8'));
      brief.workstreams[0].sources = [{ label: 'Change', url: check.url }];
      writeRested(path, brief);
      notice(at, dir, check);
      return dir;
    },
  },
  'quiet work': {
    page: 'ea', taken: 'news.told.json', code: 0, printed: { news: [quiet] },
    put(at, name) {
      const dir = deskIn(at, name);
      // The silence of the EA itself and of a desk without one is only for the user.
      const all = ['helper', 'ea', 'no-ea'].map((who) => ({ ...quiet, who, key: who, at: quiet.since }));
      notice(at, dir, ...all);
      return dir;
    },
  },
  stars: {
    page: 'ea', taken: 'stars.told.json', code: 0, printed: { stars: { added: ['api'], removed: [] } },
    put(at, name) {
      const dir = deskIn(at, name);
      writeRested(join(dir, 'stars.json'), { ids: ['api'] });
      return dir;
    },
  },
  'a closed ticket': {
    page: 'ea', taken: 'tickets.told.json', code: 0, printed: { tickets: [{ number: 'MAC-1', state: 'Done' }] },
    put(at, name) {
      const tenant = join(at.tenant, name);
      mkdirSync(tenant);
      const made = makeTicket(tenantKey(tenant), { title: 'Water the ferns', text: '', words: 'Ferns', attachments: [], from: `${name}/request-1` });
      const { file } = moveOnPage(tenantKey(tenant), { number: made.number, state: 'Done', was: 'Todo' });
      const ticket = JSON.parse(readFileSync(file, 'utf8'));
      ticket.history.at(-1).at = ago(MINUTE).toISOString();
      write(file, ticket);
      const dir = deskIn(at, name, [made.number]);
      const desks = join(process.env.AGENT_PAGES_HOME!, 'desks.json');
      write(desks, { ...(existsSync(desks) && JSON.parse(readFileSync(desks, 'utf8'))), [dirId(dir)]: { dir, tenant } });
      return dir;
    },
  },
  'the request to hand over': {
    page: 'ea', taken: 'handover.1.told', code: 0, printed: { handover: { askedAt: '2026-01-02T03:04:05Z', tokens: 250_000 } },
    put(at, name) {
      const dir = deskIn(at, name);
      writeHandover(dir, asked());
      return dir;
    },
  },
  'the outcome of a handover': {
    page: 'ea', isFirst: true, taken: 'handover.1.heard', code: 0, printed: { handover: { outcome: 'called off', why: 'nobody came' } },
    put(at, name) {
      const dir = deskIn(at, name);
      const hand = { ...asked(), offeredAt: '2026-01-02T03:04:05Z' };
      writeHandover(dir, hand);
      settle(dir, hand, { outcome: 'called off', why: 'nobody came' });
      return dir;
    },
  },
  'the outcome of a handover that ends while it waits': {
    page: 'ea', taken: 'handover.1.heard', code: 0, printed: { handover: { outcome: 'called off', why: 'nobody came' } },
    put(at, name) {
      const dir = deskIn(at, name);
      writeHandover(dir, { ...asked(), offeredAt: '2026-01-02T03:04:05Z' });
      return dir;
    },
    later: (dir) => settle(dir, readHandover(dir)!, { outcome: 'called off', why: 'nobody came' }),
  },
  'the request to close': {
    page: 'ea', env: { HC_TERMINAL_ID: 't5' }, taken: 'close.told.json', code: 0, printed: { close: { askedAt: '2100-01-02T03:04:05Z' } },
    put(at, name) {
      const dir = deskIn(at, name);
      // No file on the desk may be newer than the request.
      write(join(dir, 'close.json'), { at: '2100-01-02T03:04:05Z', terminal: 't5', quietMs: 1_000 });
      return dir;
    },
  },
  'a submitted round': {
    page: 'grill', taken: 'rounds/1.delivered', code: 0, printed: { round: 1, roundNotes: 'Short.', vetoes: [], answers: [] },
    put(at, name) {
      const dir = grillIn(at, name);
      write(join(dir, 'rounds', '1.json'), roundOf('submitted'));
      return dir;
    },
  },
  'an aborted round': {
    page: 'grill', taken: 'rounds/1.delivered', code: 3, printed: { round: 1, aborted: true },
    put(at, name) {
      const dir = grillIn(at, name);
      write(join(dir, 'rounds', '1.json'), roundOf('aborted'));
      return dir;
    },
  },
  'a closed round': {
    page: 'grill', taken: 'rounds/1.delivered', code: 4, printed: { round: 1, closed: true, note: 'In chat.', notSubmitted: { roundNotes: 'Short.', vetoes: [], answers: [] } },
    put(at, name) {
      const dir = grillIn(at, name);
      write(join(dir, 'rounds', '1.json'), roundOf('closed', { closeNote: 'In chat.' }));
      return dir;
    },
  },
};

function start(t: TestContext, page: string, dir: string, env: NodeJS.ProcessEnv, args: string[] = [], stdout: 'pipe' | number = 'pipe') {
  const child = spawn(process.execPath, [cliOf(page), 'wait', dir, ...args], { env, stdio: ['ignore', stdout, 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  const seen = { out: '', err: '' };
  child.stdout?.on('data', (data) => { seen.out += data; });
  child.stderr!.on('data', (data) => { seen.err += data; });
  // A wait that lost its news never ends by itself.
  const ended = within(once(child, 'close'), 'the end of a wait').then(([code]) => ({ code: code as number | null, ...seen }));
  ended.catch(() => {});
  return { child, seen, ended };
}

/** Puts news that comes later there, once the wait runs. */
async function bring({ later }: News, dir: string) {
  if (!later) return;
  await until(() => liveWaiters(dir).length, 1);
  later(dir);
}

/** What is left of the printed object once the text for the agent is off, which has to be there where the desk gives one. */
function withoutHowTo(printed: Record<string, unknown>): unknown {
  const { howToAnswer, ...rest } = printed;
  if (Array.isArray(rest.tickets)) rest.tickets = rest.tickets.map(({ file, ...ticket }) => (assert.ok(existsSync(file)), ticket));
  return rest;
}

const stoppedText = (page: string, dir: string) => {
  const [what, again] = page === 'ea' ? ['desk', 'ea-page next'] : ['session', 'grill-page log'];
  return `this wait was stopped. Unless you did that, another session can have this ${what} now. If it was printing an answer, run ${again} '${dir}' to find that again\n`;
};

const waitersIn = (dir: string) => readdirSync(join(process.env.AGENT_PAGES_HOME!, 'waiters', dirId(dir)));

test('next leaves check news for the waiting EA and still names it after delivery', async (t) => {
  const at = shop(t);
  const dir = NEWS['pull checks'].put(at, 'read');
  const next = () => execFileSync(process.execPath, [cliOf('ea'), 'next', dir], { env: at.env, encoding: 'utf8' });
  assert.match(next(), /note checks green/);
  const first = await start(t, 'ea', dir, at.env, ['--timeout', '0']).ended;
  assert.equal(first.code, 0);
  assert.deepEqual(JSON.parse(first.out).news, [check]);
  assert.ok(next().includes(check.at));
  assert.equal((await start(t, 'ea', dir, at.env, ['--timeout', '0']).ended).code, 2);
});

test('a wait prints each kind of news with its exit code, and the next one does not get it again', async (t) => {
  const at = shop(t);
  for (const [what, news] of Object.entries(NEWS)) {
    await t.test(what, async (t) => {
      const { page, put, taken, code, printed, env } = news;
      const dir = put(at, what.replaceAll(' ', '-'));
      const wait = start(t, page, dir, { ...at.env, ...env });
      await bring(news, dir);
      const first = await wait.ended;
      assert.deepEqual([first.code, first.err], [code, '']);
      assert.deepEqual(withoutHowTo(JSON.parse(first.out)), printed);
      const isOneLine = page === 'grill' && code !== 0;
      assert.equal(first.out, `${JSON.stringify(JSON.parse(first.out), null, isOneLine ? 0 : 2)}\n`);
      assert.ok(existsSync(join(dir, taken)));
      const second = await start(t, page, dir, { ...at.env, ...env }, ['--timeout', '0']).ended;
      assert.deepEqual([second.code, second.out], [2, '']);
      assert.deepEqual(waitersIn(dir), [], 'and no record of a wait stays');
    });
  }
});

test('of several news, a wait prints the one that counts most first', async (t) => {
  const at = shop(t);
  const dir = NEWS['a closed ticket'].put(at, 'desk');
  write(join(dir, 'parallel.json'), { on: true });
  writeRested(join(dir, 'stars.json'), { ids: ['api'] });
  submit(dir);
  write(join(dir, 'close.json'), { at: '2100-01-02T03:04:05Z', terminal: 't5', quietMs: 1_000 });
  const env = { ...at.env, HC_TERMINAL_ID: 't5' };
  const kinds: string[] = [];
  for (;;) {
    const { code, out } = await start(t, 'ea', dir, env, ['--timeout', '0']).ended;
    if (code !== 0) break;
    kinds.push(Object.keys(JSON.parse(out))[0]);
  }
  assert.deepEqual(kinds, ['n', 'parallel', 'stars', 'tickets', 'close']);

  const other = NEWS['the request to hand over'].put(at, 'other');
  write(join(other, 'parallel.json'), { on: true });
  submit(other);
  notice(at, other, { ...quiet, who: 'helper', key: 'a', at: quiet.since });
  const order = [];
  for (let i = 0; i < 4; i++) order.push(Object.keys(JSON.parse((await start(t, 'ea', other, at.env, ['--timeout', '0']).ended).out || '{}'))[0]);
  assert.deepEqual(order, ['n', 'news', 'handover', undefined], 'and nothing of the switch to an EA that is to hand over');
});

test('a wait says why it ends without news', async (t) => {
  const at = shop(t);
  const desk = deskIn(at, 'desk');
  const grill = grillIn(at, 'grill');
  const ends = async (page: string, dir: string, ...args: string[]) => {
    const { code, out, err } = await start(t, page, dir, at.env, args).ended;
    return [code, out, err];
  };
  assert.deepEqual(await ends('ea', desk, '--timeout', '0'), [2, '', 'nothing submitted yet\n']);
  assert.deepEqual(await ends('ea', join(at.root, 'nowhere'), '--timeout', '0'), [1, '', `ea-page: no brief in ${join(at.root, 'nowhere')}\n`]);
  assert.deepEqual(await ends('grill', grill, '--timeout', '0'), [1, '', `grill-page: no round in ${grill}\n`]);
  write(join(grill, 'rounds', '1.json'), roundOf('open'));
  assert.deepEqual(await ends('grill', grill, '--timeout', '0.3'), [2, '', 'round 1 is still open\n']);
  for (const page of ['ea', 'grill']) {
    const [code, out, err] = await ends(page, page === 'ea' ? desk : grill, '--timeout', 'soon');
    assert.deepEqual([code, out], [64, '']);
    assert.ok(String(err).startsWith(`${page}-page: --timeout takes a non-negative number of seconds\nusage:\n`));
  }
  const ending = start(t, 'grill', grill, at.env, ['--timeout', '2']);
  await until(() => liveWaiters(grill).length, 1);
  write(join(grill, 'rounds', '1.json'), roundOf('submitted', { delivered: true }));
  assert.deepEqual(await ending.ended, { code: 2, out: '', err: 'round 1 was already delivered; waiting for a new round\n' });
});

test('a fault while a wait runs ends it with the reason in one line', async (t) => {
  const at = shop(t);
  const grill = grillIn(at, 'grill');
  write(join(grill, 'rounds', '1.json'), roundOf('open'));
  const wait = start(t, 'grill', grill, at.env);
  await until(() => liveWaiters(grill).length, 1);
  writeFileSync(join(grill, 'rounds', '1.json'), '{');
  const { code, out, err } = await wait.ended;
  assert.deepEqual([code, out], [1, '']);
  assert.match(err, /^grill-page: cannot read .*1\.json: .*\n$/);
  assert.deepEqual(waitersIn(grill), []);
});

test('a wait takes no round that it cannot print', async (t) => {
  const at = shop(t);
  const grill = grillIn(at, 'grill');
  const { settled, ...rest } = roundOf('submitted');
  write(join(grill, 'rounds', '1.json'), rest);
  const { code, out } = await start(t, 'grill', grill, at.env).ended;
  assert.deepEqual([code, out, existsSync(join(grill, 'rounds', '1.delivered'))], [1, '', false]);
  write(join(grill, 'rounds', '1.json'), { ...rest, settled });
  assert.equal((await start(t, 'grill', grill, at.env).ended).code, 0, 'and the next one prints it once it is whole');
});

test('a submission is printed although the desk beside it cannot be read', async (t) => {
  const at = shop(t);
  const desk = deskIn(at, 'desk');
  submit(desk);
  writeFileSync(join(desk, 'desk.json'), '{');
  const { code, out } = await start(t, 'ea', desk, at.env).ended;
  assert.deepEqual([code, JSON.parse(out || '{}').notes], [0, 'Yes.']);
});

test('a wait that cannot write its answer to a file fails and says where the answer is', async (t) => {
  const at = shop(t);
  const desk = deskIn(at, 'desk');
  submit(desk);
  const path = join(at.root, 'out');
  writeFileSync(path, '');
  const { code, err } = await start(t, 'ea', desk, at.env, [], openSync(path, 'r')).ended;
  assert.deepEqual([code, err.replace(/: EBADF.*write\./, ':')], [1, 'ea-page: this wait took an answer and could not print it: Run ea-page next or grill-page log to find that again\n']);
});

test('each signal ends a wait with its own code, and leaves no record and no sign of work', async (t) => {
  const at = shop(t);
  const desk = deskIn(at, 'desk');
  const grill = grillIn(at, 'grill');
  write(join(grill, 'rounds', '1.json'), roundOf('open'));
  const panes = join(process.env.AGENT_PAGES_HOME!, 'panes', dirId(desk));
  const panesOn = () => (existsSync(panes) ? readdirSync(panes).filter((name) => name.endsWith('.json')).map((name) => join(panes, name)) : []);
  const changed = () => Math.min(...panesOn().map((path) => Date.now() - statSync(path).mtimeMs));
  for (const [page, dir] of [['ea', desk], ['grill', grill]]) {
    for (const [signal, code] of [['SIGINT', 130], ['SIGHUP', 129], ['SIGTERM', 143]] as const) {
      const wait = start(t, page, dir, at.env);
      await until(() => liveWaiters(dir).length, 1);
      // A wait of a desk notes its terminal just after its record.
      if (page === 'ea') {
        await until(() => changed() < MINUTE / 2, true);
        for (const pane of panesOn()) utimesSync(pane, ago(MINUTE), ago(MINUTE));
      }
      wait.child.kill(signal);
      assert.deepEqual(await wait.ended, { code, out: '', err: signal === 'SIGTERM' ? stoppedText(page, dir) : '' }, `${page} ${signal}`);
      assert.deepEqual(waitersIn(dir), []);
    }
  }
  assert.ok(changed() > MINUTE / 2, 'a stopped wait is no act of its agent on the desk');
  submit(desk);
  assert.equal((await start(t, 'ea', desk, at.env).ended).code, 0);
  assert.ok(changed() < MINUTE / 2, 'and one that got an answer is');
});

/** A pipe that is full, so that what a command prints stays in that command until somebody reads. */
function fullPipe(folder: string, name: string) {
  const path = join(folder, `${name}.pipe`);
  execFileSync('mkfifo', [path]);
  const own = openSync(path, constants.O_RDWR | constants.O_NONBLOCK);
  const unlessBusy = (use: () => number) => {
    try {
      return use();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EAGAIN') return 0;
      throw err;
    }
  };
  let filled = 0;
  for (const size of [4096, 1]) {
    for (let n = -1; n !== 0;) filled += n = unlessBusy(() => writeSync(own, '.'.repeat(size)));
  }
  return {
    input: openSync(path, 'w'),
    /** Reads what a command printed, until it has ended. */
    async readUntil(ended: Promise<unknown>): Promise<string> {
      const isOver = ended.then(() => true);
      const chunks: Buffer[] = [];
      for (let over = false; ;) {
        const chunk = Buffer.alloc(65_536);
        const n = unlessBusy(() => readSync(own, chunk));
        if (n) chunks.push(chunk.subarray(0, n));
        else if (over) return Buffer.concat(chunks).toString('utf8').slice(filled);
        else over = await Promise.race([isOver, new Promise<false>((resolve) => setTimeout(resolve, 5, false))]);
      }
    },
  };
}

test('a wait that is stopped right after it took something still prints all of it', async (t) => {
  const at = shop(t);
  // A wait without a record says nothing when it is stopped, so this tells that the signal has arrived.
  const [arrived, tell] = ['arrived', 'tell.mjs'].map((name) => join(at.root, name));
  writeFileSync(tell, `
    import { writeFileSync } from 'node:fs';
    const emit = process.emit;
    process.emit = function (name, ...more) {
      if (name === 'SIGTERM') writeFileSync(${JSON.stringify(arrived)}, '');
      return emit.call(this, name, ...more);
    };
  `);
  for (const [what, news] of Object.entries(NEWS)) {
    await t.test(what, async (t) => {
      const { page, put, taken, printed, env, isFirst } = news;
      const dir = put(at, `stopped-${what.replaceAll(' ', '-')}`);
      const pipe = fullPipe(at.root, what);
      const wait = start(t, page, dir, { ...at.env, ...env, ...(isFirst && { NODE_OPTIONS: `--import ${tell}` }) }, [], pipe.input);
      await bring(news, dir);
      await until(() => existsSync(join(dir, taken)), true);
      wait.child.kill('SIGTERM');
      if (isFirst) await Promise.race([wait.ended, until(() => existsSync(arrived), true)]);
      else await until(() => wait.seen.err !== '', true);
      const out = await pipe.readUntil(wait.ended);
      assert.deepEqual(withoutHowTo(JSON.parse(out || '{}')), printed);
      const { code, err } = await wait.ended;
      assert.deepEqual([code, err], [143, isFirst ? '' : stoppedText(page, dir)]);
      if (!isFirst) assert.deepEqual(waitersIn(dir), []);
    });
  }
});
