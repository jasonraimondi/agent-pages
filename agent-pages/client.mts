import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { closeSync, fchmodSync, openSync } from 'node:fs';
import { join } from 'node:path';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { HttpError } from './http.mts';
import { requireInstalled } from './installed.mts';
import { sweepDrafts } from './src/files.mts';
import { runProgram } from './src/herdr/herdr.mts';
import { failThrown, fromPromise } from './src/run.mts';
import { withLock } from './src/waiting/lock.mts';
import { ofThisMachine, Processes } from './src/waiting/processes.mts';
import { ensureHomeDir, home, pageUrl, pageUrls, readServerInfo, type ServerInfo, version } from './store.mts';

const SERVER = join(import.meta.dirname, 'serve.mts');
const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 5_000;
const LOOK_AGAIN_MS = 100;

/** Calls a path below the token: a GET, or a POST when there is a body. */
export const call = (info: ServerInfo, path: string, body?: unknown) =>
  fromPromise(async () => {
    const res = await fetch(
      pageUrl(info, path),
      body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) },
    );
    if (!res.ok) throw new HttpError(res.status, await res.text());
    return await res.json() as Record<string, unknown>;
  }).pipe(Effect.onInterrupt(() => Effect.sync(() => {
    if (body !== undefined) console.error('this command was stopped before the server answered, so its change may have arrived. Look before you run it again');
  })));

const running = Effect.gen(function* () {
  const info = readServerInfo();
  if (!info) return null;
  const ping = yield* call(info, 'api/ping');
  return ping.version === info.version ? info : null;
}).pipe(failThrown, Effect.orElseSucceed(() => null));

/** Runs `start` for one command at a time, so that two of them never start a server each. */
function withStartLock<A, E>(start: Effect.Effect<A, E>) {
  const folder = ensureHomeDir();
  const lock = { path: join(folder, 'server.lock'), name: 'server startup lock', timeoutMs: STOP_TIMEOUT_MS + START_TIMEOUT_MS };
  const sweep = sweepDrafts(folder, /^server\.lock(\.reap)?$/, ofThisMachine.isAlive);
  return Effect.provideService(withLock(lock, Effect.andThen(sweep, start)), Processes, ofThisMachine);
}

const isServing = (info: ServerInfo) =>
  call(info, 'api/ping').pipe(Effect.map((ping) => ping.pid === info.pid), failThrown, Effect.orElseSucceed(() => false));

const stopServer = Effect.fnUntraced(function* (info: ServerInfo) {
  yield* Effect.ignore(call(info, 'api/stop', { pid: info.pid }));
  const deadline = (yield* Clock.currentTimeMillis) + STOP_TIMEOUT_MS;
  while ((yield* Clock.currentTimeMillis) < deadline) {
    if (!(yield* isServing(info))) return;
    yield* Effect.sleep(LOOK_AGAIN_MS);
  }
});

export const stopRunning = Effect.gen(function* () {
  const info = yield* running;
  if (info) yield* stopServer(info);
});

/** A server whose code does not load would leave the user with none, once the old one has stopped. */
const requireLoadable = Effect.gen(function* () {
  const { code, stderr } = yield* runProgram(process.execPath, [SERVER, '--check'], { timeoutMs: START_TIMEOUT_MS, killSignal: 'SIGTERM' });
  if (code === 0) return;
  const reason = stderr.split('\n    at ')[0].trim() || 'it did not end in time';
  return yield* Effect.fail(new Error(`the new code of the server does not load. Nothing was sent, and the running server goes on.\n${reason}`));
});

function spawnServer(): ChildProcess {
  const log = openSync(join(ensureHomeDir(), 'serve.log'), 'a', 0o600);
  try {
    try { fchmodSync(log, 0o600); } catch {}
    const child = spawn(process.execPath, [SERVER], {
      detached: true,
      stdio: ['ignore', log, log],
    });
    child.unref();
    return child;
  } finally {
    closeSync(log);
  }
}

const startServer = Effect.fnUntraced(function* (current: string) {
  const child = spawnServer();
  const deadline = (yield* Clock.currentTimeMillis) + START_TIMEOUT_MS;
  for (;;) {
    const over = child.exitCode !== null || child.signalCode !== null || (yield* Clock.currentTimeMillis) >= deadline;
    const info = yield* running;
    // The code can change while the server starts, and then it has another version than this command.
    if (info && (info.version === current || info.pid === child.pid)) return info;
    if (over) break;
    yield* Effect.sleep(LOOK_AGAIN_MS);
  }
  // A server that wrote its address has begun to answer, so other processes may already use it.
  if (readServerInfo()?.pid !== child.pid) child.kill();
  return yield* Effect.fail(new Error(`the server didn't start; see ${join(home(), 'serve.log')}`));
});

/** Gives the running server, replacing one that runs older code. */
export const ensureServer = Effect.gen(function* () {
  const current = version();
  const live = yield* running;
  if (live?.version === current) return live;

  return yield* withStartLock(Effect.gen(function* () {
    const again = yield* running;
    if (again?.version === current) return again;
    requireInstalled();
    if (again) yield* requireLoadable;
    // A command that is stopped half way would leave the user without a server, or the next command would start a second one.
    return yield* Effect.uninterruptible(Effect.andThen(again ? stopServer(again) : Effect.void, startServer(current)));
  }));
}).pipe(failThrown);

function openInBrowser(url: string): boolean {
  try {
    execFileSync('open', [url], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Opens a page the agent just changed, unless a tab already shows any page. */
export const announce = (info: ServerInfo, path: string) =>
  call(info, 'api/tabs').pipe(
    Effect.map(({ open }) => {
      if (open) return 'A page is already open, so no new tab. It may show something else.';
      return openInBrowser(pageUrl(info, path)) ? 'Opened the page in a new tab.' : "Couldn't open a browser: ask the user to open the URL.";
    }),
    failThrown,
    Effect.orElseSucceed(() => 'The push is saved, but the server did not say whether a page is open, so no new tab.'),
    Effect.map((line) => console.log(line)),
  );

export const openPage = Effect.fnUntraced(function* (path: string) {
  const info = yield* ensureServer;
  const urls = yield* fromPromise(() => pageUrls(info, path));
  console.log(urls.join('\n'));
  if (!openInBrowser(pageUrl(info, path))) {
    console.log("Couldn't open a browser: ask the user to open the URL.");
  }
});
