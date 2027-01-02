import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { writeHandover } from '../agent-pages/ea/handover.ts';
import { writeTicket } from '../agent-pages/new-ticket.mjs';
import { version } from '../agent-pages/store.ts';
import { cleanUp, guardScratch, startPages, until, within, workstream } from './page-harness.ts';

const cliOf = (page: string) => join(import.meta.dirname, '..', 'agent-pages', page, 'cli.ts');
const BRIEF = { title: 'Shop', asOf: '2026-01-02T03:04:05Z', summary: 'Fine.', workstreams: [{ id: 'api', name: 'API', status: 'on-track', headline: 'Fine.' }] };
/** No system gives a process this number, so nothing that ends a server by it can hit another process. */
const NO_PID = 2 ** 30;
const REPLACE_SERVER_TIMEOUT_MS = 30_000;
const ROUND = { n: 1, title: 'Names', status: 'open', notes: '', questions: [], settled: [], delivered: false };

/** A desk, a grill and the files that commands take, in a folder of its own, and the environment of an agent in `t5`. */
function shop(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'commands-')));
  cleanUp(t, guardScratch(root).stop);
  const [home, bin, notebook, dir, grill] = ['home', 'bin', 'notebook', 'desk', 'grill'].map((name) => join(root, name));
  for (const folder of [home, bin, notebook, join(dir, 'briefs'), join(grill, 'rounds')]) mkdirSync(folder, { recursive: true });
  for (const name of ['hc', 'herdr-app', 'claude']) symlinkSync('/usr/bin/false', join(bin, name));
  symlinkSync('/usr/bin/true', join(bin, 'open'));
  const file = (name: string, value: unknown) => {
    writeFileSync(join(root, name), typeof value === 'string' ? value : JSON.stringify(value));
    return join(root, name);
  };
  file('desk/briefs/1.json', BRIEF);
  file('grill/rounds/1.json', ROUND);
  const env = {
    ...process.env, HOME: root, AI_NOTEBOOK_PATH: notebook, AGENT_PAGES_HOME: home, AGENT_PAGES_HOST: '127.0.0.1', AGENT_PAGES_URL: '', AGENT_PAGES_PORT: '0',
    AGENT_PAGES_LINEAR_URL: 'http://127.0.0.1:9/', AGENT_PAGES_LINEAR_SECRET: '', AGENT_PAGES_SLACK_URL: 'http://127.0.0.1:9/', AGENT_PAGES_SLACK_SECRET: '',
    HC_TERMINAL_ID: '', REX_BLOCK: 't5', EA_HANDOVER: '', AI_AGENT: 'claude-code_2-1-0_agent', CLAUDE_PID: String(process.pid), PATH: `${bin}:${process.env.PATH}`,
  };
  return { root, home, dir, grill, env, file, brief: file('brief.json', BRIEF), text: file('text.md', 'Hello\n') };
}
type Shop = ReturnType<typeof shop>;

/** Runs a command. A signal that ends the process counts as the number that a shell shows for it. */
function start(t: TestContext, { root, env, timeoutMs }: Pick<Shop, 'root' | 'env'> & { timeoutMs?: number }, page: string, args: string[], more: NodeJS.ProcessEnv = {}, out: 'pipe' | number = 'pipe') {
  const child = spawn(process.execPath, [cliOf(page), ...args], { cwd: root, env: { ...env, ...more }, stdio: ['ignore', out, 'pipe'] });
  const seen = { out: '', err: '' };
  child.stderr!.on('data', (data) => { seen.err += data; });
  /** Takes what the command prints, which stays in the pipe and the command until then. */
  const read = () => child.stdout?.on('data', (data) => { seen.out += data; });
  const exited = within(once(child, 'exit'), `the end of ${page} ${args[0]}`, timeoutMs);
  cleanUp(t, () => exited.then(() => {}).finally(() => child.kill('SIGKILL')));
  const codeOf = ([code, signal]: [number | null, NodeJS.Signals | null]) => code ?? 128 + constants.signals[signal!];
  return {
    child, read, exited: exited.then((end) => codeOf(end as any)),
    ended: () => {
      read();
      return within(once(child, 'close'), `the end of ${page} ${args[0]}`, timeoutMs).then((end) => ({ code: codeOf(end as any), ...seen }));
    },
  };
}

/** A server that answers as `answer` says, and that a command takes for the one of `current` code. */
async function fakeServer(t: TestContext, { home }: Shop, current: string, answer: (path: string, res: ServerResponse) => void) {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    req.resume().on('end', () => {
      const path = req.url!.replace('/token/', '');
      if (path === 'api/ping') return res.end(JSON.stringify({ version: current, pid: NO_PID }));
      asked.push(path);
      answer(path, res);
    });
  });
  const close = async () => {
    server.close();
    server.closeAllConnections();
  };
  cleanUp(t, close);
  await new Promise<void>((resolve) => { server.listen(0, '0.0.0.0', resolve); });
  writeFileSync(join(home, 'server.json'), JSON.stringify({ port: (server.address() as AddressInfo).port, token: 'token', pid: NO_PID, version: current }));
  return { asked, close };
}

/** Each command that changes something through the server, and where it sends that. */
const CHANGES: Record<string, { page: 'ea' | 'grill'; path: string; args(at: Shop): string[] }> = {
  brief: { page: 'ea', path: 'ea/api/push', args: ({ dir, brief }) => ['brief', dir, brief] },
  reply: { page: 'ea', path: 'ea/api/entry', args: ({ dir, text }) => ['reply', dir, 'api', text] },
  progress: { page: 'ea', path: 'ea/api/entry', args: ({ dir }) => ['progress', dir, 'api', 'Half way'] },
  fold: { page: 'ea', path: 'ea/api/entry', args: ({ dir }) => ['fold', dir, 'request-1', 'api'] },
  'make-ticket': { page: 'ea', path: 'ea/api/ticket', args: ({ dir, text }) => ['make-ticket', dir, 'request-1', text] },
  'move-ticket': { page: 'ea', path: 'ea/api/ticket', args: ({ dir }) => ['move-ticket', dir, 'MAC-1', 'Done'] },
  handover: { page: 'ea', path: 'ea/api/handover', args: ({ dir, text }) => ['handover', dir, text] },
  round: { page: 'grill', path: 'api/push', args: ({ grill, file }) => ['round', grill, file('round.json', ROUND)] },
  close: { page: 'grill', path: 'api/close', args: ({ grill }) => ['close', grill] },
  done: { page: 'grill', path: 'api/done', args: ({ grill }) => ['done', grill] },
};
/** Asks the agent of this test to hand the desk over, without which `handover` sends nothing. */
const askHandover = ({ dir }: Shop) =>
  writeHandover(dir, { h: 1, from: { pid: process.pid, at: new Date().toISOString(), terminal: 't5' }, own: true, tokens: 250_000, askedAt: '2026-01-02T03:04:05Z' });

test('a command that is called wrongly says what is wrong, prints the usage and exits with 64', { concurrency: 4 }, async (t) => {
  const at = shop(t);
  const { dir, brief, text } = at;
  const wrong: [string, string[], string][] = [
    ['ea', [], 'no command'], ['ea', [''], 'no command'], ['ea', ['nope'], 'unknown command nope'], ['grill', ['toString'], 'unknown command toString'],
    ['ea', ['serve', 'x'], 'expected 0 argument(s)'], ['grill', ['stop', 'x'], 'expected 0 argument(s)'], ['ea', ['next', '--help', 'x'], 'expected 0 or 1 argument(s)'],
    ['ea', ['brief', dir, brief, '--nope'], 'expected 2 argument(s)'], ['ea', ['brief', dir, brief, '--base'], '--base needs a value'], ['ea', ['brief', dir, brief, '--base='], '--base takes a brief number'],
    ['ea', ['brief', dir, brief, '--base', '1', '--base', '2'], 'expected 2 argument(s)'], ['ea', ['reply', dir, 'api', text, '--handled', '3,'], '--handled takes submission numbers, such as 3 or 3,4'],
    ['ea', ['approved', dir, 'x', 'api/gate', dir], '<submission> is a number, such as 3'], ['ea', ['move-ticket', dir, 'MAC-1'], 'expected 3 or 4 argument(s)'], ['grill', ['round', dir, brief, '--topic', '--repo'], '--topic needs a value'],
  ];
  await Promise.all(wrong.map(async ([page, args, why]) => {
    const { code, out, err } = await start(t, at, page, args).ended();
    assert.deepEqual([code, out, err.split('\n').slice(0, 2)], [64, '', [`${page}-page: ${why}`, 'usage:']], args.join(' '));
  }));
  for (const page of ['ea', 'grill']) {
    const { code, out, err } = await start(t, at, page, ['--help', 'x']).ended();
    assert.deepEqual([code, out.split('\n')[0], err], [0, 'usage:', '']);
  }
});

test('a command sends its change once, and never says that it worked when the server did not', async (t) => {
  const reset = (res: ServerResponse) => res.socket!.destroy();
  for (const [what, answer, why] of [
    ['refused', (res) => res.writeHead(409).end('not now'), 'not now'],
    ['cut off', reset, 'fetch failed'],
    ['no JSON', (res) => res.end('<html>'), 'JSON'],
  ] as [string, (res: ServerResponse) => unknown, string][]) {
    await t.test(what, async (t) => {
      const at = shop(t);
      askHandover(at);
      const { asked } = await fakeServer(t, at, version(), (_, res) => answer(res));
      for (const [name, { page, path, args }] of Object.entries(CHANGES)) {
        const { code, out, err } = await start(t, at, page, args(at)).ended();
        assert.deepEqual([code, out, asked.splice(0)], [1, '', [path]], name);
        assert.ok(err.startsWith(`${page}-page: `) && err.includes(why), `${name}: ${err}`);
      }
    });
  }
});

test('a command that cannot use the answer of the server says so in one line', async (t) => {
  const at = shop(t);
  await fakeServer(t, at, version(), (_, res) => res.end('null'));
  for (const name of ['brief', 'move-ticket', 'round']) {
    const { page, args } = CHANGES[name];
    const { code, out, err } = await start(t, at, page, args(at)).ended();
    assert.deepEqual([code, out], [1, ''], name);
    assert.match(err, /^(ea|grill)-page: Cannot .*\n$/);
  }
});

test('a command that is stopped while the server has its change says that it may have arrived, and sends nothing again', async (t) => {
  const at = shop(t);
  askHandover(at);
  const { asked } = await fakeServer(t, at, version(), () => {});
  for (const [name, { page, path, args }] of Object.entries(CHANGES)) {
    const command = start(t, at, page, args(at));
    await until(() => asked.length, 1);
    command.child.kill('SIGTERM');
    const err = 'this command was stopped before the server answered, so its change may have arrived. Look before you run it again\n';
    assert.deepEqual([await command.ended(), asked.splice(0)], [{ code: 143, out: '', err }, [path]], name);
  }
});

test('a command that is stopped before it sends its change says nothing of one', async (t) => {
  const at = shop(t);
  const server = createServer(() => {});
  cleanUp(t, async () => { server.close(); server.closeAllConnections(); });
  await new Promise<void>((resolve) => { server.listen(0, '0.0.0.0', resolve); });
  writeFileSync(join(at.home, 'server.json'), JSON.stringify({ port: (server.address() as AddressInfo).port, token: 'token', pid: NO_PID, version: version() }));
  const command = start(t, at, 'ea', CHANGES.brief.args(at));
  await once(server, 'request');
  command.child.kill('SIGTERM');
  assert.deepEqual(await command.ended(), { code: 143, out: '', err: '' });
});

test('a command that is stopped while it replaces the server leaves a new one, and sends nothing', async (t) => {
  const at = shop(t);
  let command: ReturnType<typeof start>;
  const old = await fakeServer(t, at, 'older', (_, res) => {
    command.child.kill('SIGTERM');
    res.end('{}', () => { void old.close(); });
  });
  command = start(t, { ...at, timeoutMs: REPLACE_SERVER_TIMEOUT_MS }, 'ea', ['brief', join(at.root, 'other'), at.brief, '--repo', at.root]);
  assert.deepEqual(await command.ended(), { code: 143, out: '', err: '' });
  assert.deepEqual(old.asked, ['api/stop']);
  const info = JSON.parse(readFileSync(join(at.home, 'server.json'), 'utf8'));
  assert.equal((await fetch(`http://127.0.0.1:${info.port}/${info.token}/api/ping`)).status, 200);
  assert.deepEqual([existsSync(join(at.root, 'other')), existsSync(join(at.home, 'server.lock'))], [false, false]);
});

test('a command starts its server only once the old one is gone, because both take the same port', async (t) => {
  const at = shop(t);
  const old = await fakeServer(t, at, 'older', (_, res) => {
    res.end('{}');
    setTimeout(old.close, 1000);
  });
  const { port } = JSON.parse(readFileSync(join(at.home, 'server.json'), 'utf8'));
  const { code, err } = await start(t, { ...at, timeoutMs: REPLACE_SERVER_TIMEOUT_MS }, 'ea', ['progress', at.dir, 'api', 'Half way'], { AGENT_PAGES_PORT: String(port) }).ended();
  // Only the new server can say this. A `brief` would also wait five seconds for the tabs of the old one.
  assert.deepEqual([code, err, old.asked], [1, 'ea-page: no such desk: push a brief first\n', ['api/stop']]);
});

test('a command that is stopped while it checks the new code leaves the old server alone', async (t) => {
  const at = shop(t);
  const checking = join(at.root, 'checking');
  const hook = at.file('hook.mjs', `
    import { writeFileSync } from 'node:fs';
    if (process.argv.includes('--check')) {
      writeFileSync(${JSON.stringify(checking)}, String(process.pid));
      setInterval(() => {}, 1000);
      await new Promise(() => {});
    }
  `);
  const { asked } = await fakeServer(t, at, 'older', (_, res) => res.end('{}'));
  const command = start(t, at, 'ea', ['progress', at.dir, 'api', 'Half way'], { NODE_OPTIONS: `--import=${hook}` });
  await until(() => existsSync(checking) && readFileSync(checking, 'utf8') !== '', true);
  const pid = Number(readFileSync(checking, 'utf8'));
  cleanUp(t, async () => { try { process.kill(pid, 'SIGKILL'); } catch {} });
  command.child.kill('SIGTERM');
  assert.deepEqual([await command.ended(), asked], [{ code: 143, out: '', err: '' }, []]);
});

/** A desk whose user approved a new ticket, and the command that takes the approval to the folder `out`. */
async function approvedTicket(t: TestContext) {
  const draft = { title: 'Pot sizes', team: 'SHOP', state: 'Backlog', person: 'Me', text: 'How big?', teams: [{ key: 'SHOP', name: 'Shop', states: ['Backlog'], people: [] }] };
  const pages = await startPages(t);
  const url = await pages.brief('desk', workstream('pots', { questions: [{ id: 'ticket', header: 'New ticket', question: 'Create it?', draft }] }));
  const dir = pages.folder('desk');
  const send = async (path: string, body: object) =>
    assert.equal((await fetch(`${url}api/${path}`, { method: 'POST', body: JSON.stringify(body) })).status, 200);
  await send('draft', { brief: 1, key: 'pots/ticket', picked: ['Create the ticket'], notes: '' });
  await send('submit', { brief: 1, approves: { 'pots/ticket': writeTicket(draft) } });
  const out = join(dir, '..', 'out');
  mkdirSync(out);
  const env = { ...process.env, AGENT_PAGES_HOME: pages.folder('home'), AI_NOTEBOOK_PATH: pages.notebook, EA_HANDOVER: '' };
  const create = (more?: NodeJS.ProcessEnv, to?: number) =>
    start(t, { root: out, env } as Shop, 'ea', ['approved', dir, '1', 'pots/ticket', out, '--create'], more, to);
  return { pages, dir, out, create };
}

test('a create that is stopped once it took the approval still prints what the agent needs for the ticket', async (t) => {
  const { pages, dir, out, create } = await approvedTicket(t);
  // Many times what the pipe and both ends hold, so that the command still has most of it when it is stopped.
  const notes = 'n'.repeat(5_000_000);
  const path = join(dir, 'submissions', '1.json');
  const saved = pages.submission('desk');
  writeFileSync(path, JSON.stringify({ ...saved, submission: { ...saved.submission, notes } }));
  const command = create();
  await once(command.child.stdout!, 'readable');
  assert.ok(existsSync(join(out, '1+pots+ticket.args.sh')));
  command.child.kill('SIGTERM');
  const ended = await command.ended();
  assert.equal(JSON.parse(ended.out).submissionNote, notes);
  assert.deepEqual([ended.code, ended.err], [143, '']);
});

test('a create uses its approval up only once both files are there, and leaves none when it does not get it', async (t) => {
  const { dir, out, create } = await approvedTicket(t);
  const taken = join(dir, 'submissions', '1.pots+ticket.taken');
  /** Does `what` before the write of a file whose name ends so. */
  const at = (end: string, what: string) => {
    const hook = join(dir, '..', 'hook.mjs');
    writeFileSync(hook, `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const write = fs.writeFileSync;
      fs.writeFileSync = (path, text, ...rest) => {
        if (String(path).endsWith(${JSON.stringify(end)})) { ${what} }
        return write(path, text, ...rest);
      };
      syncBuiltinESMExports();
    `);
    return { NODE_OPTIONS: `--import=${hook}` };
  };
  const full = await create(at('.args.sh', `throw new Error('ENOSPC: no space left on device, write');`)).ended();
  assert.deepEqual([full.code, full.out, full.err], [1, '', 'ea-page: ENOSPC: no space left on device, write\n']);
  assert.deepEqual([readdirSync(out), existsSync(taken)], [[], false]);

  const late = await create(at('.args.sh', `write(${JSON.stringify(taken)}, '"Pot sizes"');`)).ended();
  assert.deepEqual([late.code, late.out, late.err], [1, '', 'ea-page: another run has just taken this approval. Create nothing\n']);
  assert.deepEqual(readdirSync(out), []);

  rmSync(taken);
  const own = join(out, '1+pots+ticket.md');
  const other = await create(at('.md', `write(${JSON.stringify(own.replace(/md$/, 'args.sh'))}, 'of another run');`)).ended();
  assert.equal(other.code, 1);
  assert.deepEqual([readdirSync(out), existsSync(taken)], [['1+pots+ticket.args.sh'], false], 'a file of another run stays');

  assert.equal((await create().ended()).code, 0);
  assert.deepEqual([readdirSync(out).sort(), existsSync(taken)], [['1+pots+ticket.args.sh', '1+pots+ticket.md'], true]);
});

test('a second create on the same approval makes nothing, and leaves the files of the first', async (t) => {
  const { dir, out, create } = await approvedTicket(t);
  const second = join(dir, '..', 'second.json');
  const hook = join(dir, '..', 'hook.mjs');
  // The second run starts and ends while the first has its files and not yet the approval.
  writeFileSync(hook, `
    import { spawnSync } from 'node:child_process';
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const write = fs.writeFileSync;
    fs.writeFileSync = (path, text, ...rest) => {
      write(path, text, ...rest);
      if (!String(path).endsWith('.args.sh')) return;
      const { status, stderr } = spawnSync(process.execPath, process.argv.slice(1), { env: { ...process.env, NODE_OPTIONS: '' }, encoding: 'utf8' });
      write(${JSON.stringify(second)}, JSON.stringify({ status, stderr }));
    };
    syncBuiltinESMExports();
  `);
  const files = ['1+pots+ticket.args.sh', '1+pots+ticket.md'];
  const first = await create({ NODE_OPTIONS: `--import=${hook}` }).ended();
  assert.deepEqual([first.code, first.err, readdirSync(out).sort()], [0, '', files]);
  const { status, stderr } = JSON.parse(readFileSync(second, 'utf8'));
  assert.equal(status, 1);
  assert.match(stderr, /create nothing/i);

  const later = await create().ended();
  assert.equal(later.code, 1);
  assert.match(later.err, /create began already[^]*Create nothing/);
  assert.deepEqual(readdirSync(out).sort(), files);
});

test('next and approved end with 1 when the file that takes their output refuses it', async (t) => {
  const { dir, out, create } = await approvedTicket(t);
  const env = { ...process.env, AGENT_PAGES_HOME: join(dir, '..', 'home'), AI_NOTEBOOK_PATH: join(dir, '..', 'notebook'), EA_HANDOVER: '' };
  const readOnly = openSync(join(dir, 'briefs', '1.json'), 'r');
  for (const run of [() => start(t, { root: out, env } as Shop, 'ea', ['next', dir], {}, readOnly), () => create({}, readOnly)]) {
    const { code, err } = await run().ended();
    assert.equal(code, 1);
    assert.match(err, /^ea-page: this command did its work and could not print the result: EBADF.*\n$/);
  }
});

test('one signal ends a command whose reader does not read, and one that reads from a pipe', async (t) => {
  const at = shop(t);
  at.file('grill/rounds/1.json', { ...ROUND, status: 'submitted', notes: 'n'.repeat(300_000) });
  const log = start(t, at, 'grill', ['log', at.grill]);
  await once(log.child.stdout!, 'readable');
  log.child.kill('SIGTERM');
  assert.equal(await log.exited, 143);

  const pipe = join(at.root, 'pipe');
  execFileSync('mkfifo', [pipe]);
  // Opens only once the command reads from it.
  const writer = spawn('/bin/sh', ['-c', 'exec 3> "$1"; echo open; sleep 20', 'sh', pipe], { stdio: ['ignore', 'pipe', 'ignore'] });
  cleanUp(t, async () => { writer.kill('SIGKILL'); });
  const reply = start(t, at, 'ea', ['reply', at.dir, 'api', pipe]);
  await once(writer.stdout, 'data');
  reply.child.kill('SIGINT');
  assert.deepEqual(await reply.ended(), { code: 130, out: '', err: '' });
});
