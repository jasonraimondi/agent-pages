import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { dirId } from '../agent-pages/store.mts';
import { cleanUp, guardScratch, until, within } from './page-harness.mts';

const CLI = join(import.meta.dirname, '..', 'agent-pages', 'ea', 'cli.mts');

/** A home without a server, and a push that has to start one. */
function newHome(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'start-lock-')));
  const guarded = guardScratch(root);
  cleanUp(t, guarded.stop);
  const [home, bin, notebook] = ['home', 'bin', 'notebook'].map((name) => join(root, name));
  for (const folder of [home, bin, notebook]) mkdirSync(folder);
  for (const name of ['hc', 'herdr-app', 'claude']) symlinkSync('/usr/bin/false', join(bin, name));
  symlinkSync('/usr/bin/true', join(bin, 'open'));
  const env = {
    ...process.env, HOME: root, AI_NOTEBOOK_PATH: notebook, AGENT_PAGES_HOME: home, AGENT_PAGES_HOST: '127.0.0.1', AGENT_PAGES_URL: '', AGENT_PAGES_PORT: '0',
    AGENT_PAGES_LINEAR_URL: 'http://127.0.0.1:9/', AGENT_PAGES_LINEAR_SECRET: '', AGENT_PAGES_SLACK_URL: 'http://127.0.0.1:9/', AGENT_PAGES_SLACK_SECRET: '',
    HC_TERMINAL_ID: '', EA_HANDOVER: '', PATH: `${bin}:${process.env.PATH}`,
  };
  const brief = join(root, 'brief.json');
  writeFileSync(brief, JSON.stringify({ title: 'Shop', asOf: '2026-01-02T03:04:05Z', summary: 'Fine.', workstreams: [{ id: 'api', name: 'API', status: 'on-track', headline: 'Fine.' }] }));
  const log = join(home, 'serve.log');
  const servers = () => (existsSync(log) ? [...readFileSync(log, 'utf8').matchAll(/serving .*\(pid (\d+)\)/g)].map(([, pid]) => Number(pid)) : []);
  // `server.json` names only one of them.
  cleanUp(t, async () => {
    for (const pid of servers()) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  });
  return {
    root,
    home,
    lock: join(home, 'server.lock'),
    /** The servers that started, by their number. */
    servers,
    push(desk: string, more: NodeJS.ProcessEnv = {}) {
      const child = spawn(process.execPath, [CLI, 'brief', join(root, desk), brief, '--repo', root], { cwd: root, env: { ...env, ...more }, stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      child.stderr.on('data', (data) => { err += data; });
      const ended = once(child, 'close').then(([code]) => [code, err]);
      // A command that is cut off can leave a server that has not said its number yet.
      cleanUp(t, () => within(ended, 'the end of a push').then(() => {}).finally(() => child.kill('SIGKILL')));
      return { child, ended };
    },
  };
}

async function deadPid(): Promise<number> {
  const child = spawn('/usr/bin/true');
  await once(child, 'exit');
  return child.pid!;
}

test('a command that saw the lock of a dead process leaves the one that another command made since', async (t) => {
  const { root, lock, servers, push } = newHome(t);
  const dead = await deadPid();
  writeFileSync(lock, `${dead}\n`);
  const [looked, goOn] = ['looked', 'go-on'].map((name) => join(root, name));
  // Holds the command between its look at the lock and what it does about it.
  const hold = join(root, 'hold.mjs');
  writeFileSync(hold, `
    import { existsSync, writeFileSync } from 'node:fs';
    const kill = process.kill.bind(process);
    process.kill = (pid, signal) => {
      if (pid === ${dead} && !existsSync(${JSON.stringify(looked)})) {
        writeFileSync(${JSON.stringify(looked)}, '');
        while (!existsSync(${JSON.stringify(goOn)})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      }
      return kill(pid, signal);
    };
  `);
  const { child, ended } = push('desk', { NODE_OPTIONS: `--import ${hold}` });
  await until(() => existsSync(looked), true);
  const own = `${process.pid}\n`;
  writeFileSync(`${lock}.new`, own);
  renameSync(`${lock}.new`, lock);
  writeFileSync(goOn, '');
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  assert.deepEqual([existsSync(lock) && readFileSync(lock, 'utf8'), servers().length, child.exitCode], [own, 0, null], 'it waits for the holder');
  renameSync(lock, `${lock}.gone`);
  assert.deepEqual(await ended, [0, '']);
  assert.deepEqual([servers().length, existsSync(lock)], [1, false]);
});

test('commands at the same moment start one server, whatever a killed command left', async (t) => {
  const dead = `${await deadPid()}\n`;
  for (const [what, left] of Object.entries({
    'a lock': { 'server.lock': dead },
    'a lock without a number, as an older version makes it first': { 'server.lock': '' },
    'a lock that it was taking away': { 'server.lock': dead, 'server.lock.reap': dead },
  })) {
    await t.test(what, async (t) => {
      const { home, lock, servers, push } = newHome(t);
      for (const [name, text] of Object.entries(left)) {
        writeFileSync(join(home, name), text);
        const before = new Date(Date.now() - 60_000);
        utimesSync(join(home, name), before, before);
      }
      const ends = await Promise.all(['a', 'b', 'c', 'd'].map((desk) => push(desk).ended));
      assert.deepEqual(ends, Array(4).fill([0, '']));
      assert.deepEqual([servers().length, existsSync(lock)], [1, false]);
    });
  }
});

test('a command that waits too long for a live holder says for which lock, and leaves that', async (t) => {
  const { root, lock, servers, push } = newHome(t);
  const own = `${process.pid}\n`;
  writeFileSync(lock, own);
  // The clock jumps by more than the limit of 35 seconds once the command has looked at the holder.
  const jump = join(root, 'jump.mjs');
  writeFileSync(jump, `
    const kill = process.kill.bind(process);
    const now = Date.now.bind(Date);
    process.kill = (pid, signal) => {
      if (pid === ${process.pid}) Date.now = () => now() + 36_000;
      return kill(pid, signal);
    };
  `);
  assert.deepEqual(await push('desk', { NODE_OPTIONS: `--import ${jump}` }).ended, [1, `ea-page: timed out waiting for server startup lock ${lock}\n`]);
  assert.deepEqual([readFileSync(lock, 'utf8'), servers()], [own, []]);
});

test('a lock that is older than the process with its number holds up no start', async (t) => {
  const { lock, servers, push } = newHome(t);
  const other = spawn('/bin/sleep', ['600'], { stdio: 'ignore' });
  cleanUp(t, async () => { other.kill('SIGKILL'); });
  writeFileSync(lock, `${other.pid}\n`);
  const before = new Date(Date.now() - 60_000);
  utimesSync(lock, before, before);
  assert.deepEqual(await push('desk').ended, [0, '']);
  assert.deepEqual([servers().length, existsSync(lock)], [1, false]);
});

test('the next server removes what a server that was killed in a save left of the text of the user, and no file that a living process can be writing', async (t) => {
  const { root, home, servers, push } = newHome(t);
  // Kills the server once the new text is on the disk, and before it has its name.
  const kill = join(root, 'kill.mjs');
  writeFileSync(kill, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => (to.endsWith('desk.json') ? process.kill(process.pid, 'SIGKILL') : rename(from, to));
    syncBuiltinESMExports();
  `);
  assert.deepEqual(await push('desk', { NODE_OPTIONS: `--import ${kill}` }).ended, [0, '']);
  const desk = join(root, 'desk');
  const { port, token } = JSON.parse(readFileSync(join(home, 'server.json'), 'utf8'));
  const url = `http://127.0.0.1:${port}/${token}/ea/${dirId(desk)}/api/note`;
  await assert.rejects(fetch(url, { method: 'POST', body: JSON.stringify({ brief: 1, notes: 'Only for you' }) }));
  const drafts = () => readdirSync(desk, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.tmp')).sort();
  const [left] = drafts();
  assert.match(left, /^desk\.json\.\d+\.\d+\.tmp$/);
  assert.match(readFileSync(join(desk, left), 'utf8'), /Only for you/);

  const dead = servers()[0];
  mkdirSync(join(desk, 'submissions'));
  const gone = [`desk.json.${dead}.tmp`, `submissions/1.json.${dead}.1.tmp`, `submissions/1.shop+ticket.taken.${dead}.2.tmp`];
  const kept = [`desk.json.${process.pid}.1.tmp`, `notes.md.${dead}.1.tmp`, `submissions/2.json.${process.pid}.1.tmp`];
  for (const name of [...gone, ...kept]) writeFileSync(join(desk, name), 'x');
  assert.deepEqual(await push('desk').ended, [0, '']);
  assert.equal(servers().length, 2);
  assert.deepEqual(drafts(), kept);
});
