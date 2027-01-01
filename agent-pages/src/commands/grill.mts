import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import * as Effect from 'effect/Effect';
import { announce, call, ensureServer, openPage } from '../../client.mts';
import {
  adoptSessions,
  allRounds,
  hasRound,
  latestRound,
  notSubmittedIn,
  readRound,
  readSessions,
  roundLog,
  roundWarnings,
  sessionHref,
  sessionId,
} from '../../grill/server.mts';
import { detectPane } from '../../hosts.mts';
import { pageUrls, readServerInfo } from '../../store.mts';
import { shows, tenantKey, tenantOf } from '../../tenant.mts';
import { oneLine } from '../../written.mts';
import { failThrown, fromPromise } from '../run.mts';
import { attempt } from '../waiting/command.mts';
import { waitOnSession } from '../waiting/session.mts';
import { flag, hasFlag, parseTimeout, positional, pushFolder, readJsonFile } from './arguments.mts';
import { type Command, type Commands, printWarnings } from './cli.mts';

function git(cwd: string, args: string[]): string | null {
  try {
    const text = execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return text.trim() || null;
  } catch {
    return null;
  }
}

/** The session's page below the token, among the pages of the tenant the server keeps for it. */
function sessionPath(dir: string): string {
  const id = sessionId(dir);
  return sessionHref('', { id, tenant: readSessions().find((s) => s.id === id)?.tenant });
}

function sessionDir(arg: string): string {
  const dir = resolve(arg);
  if (!hasRound(dir)) throw new Error(`no round in ${dir}`);
  return dir;
}

const round: Command = (args) => {
  const topic = flag(args, '--topic');
  const repo = flag(args, '--repo');
  const [dirArg, file] = positional(args, 2);
  const folder = pushFolder(repo);
  const dir = resolve(dirArg);
  const questions = readJsonFile(file);
  return Effect.gen(function* () {
    const info = yield* ensureServer;
    const pushed = yield* call(info, 'api/push', {
      dir,
      topic,
      cwd: process.cwd(),
      repo: git(folder, ['rev-parse', '--show-toplevel']),
      branch: git(folder, ['branch', '--show-current']),
      tenant: tenantOf(folder),
      agentPane: detectPane(process.env),
      round: questions,
    });
    const where = `${pushed.appended ? 'Added to round' : 'Round'} ${String(pushed.round)}`;
    printWarnings(() => roundWarnings(questions));
    const path = sessionPath(dir);
    const urls = yield* fromPromise(() => pageUrls(info, path));
    console.log(`${where}: ${urls.join('\n')}`);
    yield* announce(info, path);
    return 0;
  }).pipe(failThrown);
};

const wait: Command = (args) => {
  const replace = hasFlag(args, '--replace');
  const seconds = parseTimeout(flag(args, '--timeout'));
  const [dirArg] = positional(args, 1);
  return waitOnSession(resolve(dirArg), { replace, seconds });
};

const close: Command = (args) => {
  const note = flag(args, '--note');
  const [dirArg] = positional(args, 1);
  const dir = resolve(dirArg);
  const latest = latestRound(dir);
  if (!latest) throw new Error(`no round in ${dir}`);
  return Effect.gen(function* () {
    const info = yield* ensureServer;
    yield* call(info, 'api/close', { session: sessionId(dir), round: latest.n, note });
    console.log(`Closed round ${latest.n}.`);
    const entered = notSubmittedIn(readRound(dir, latest.n));
    if (entered.notSubmitted) {
      console.log(
        'The user entered this on the page but did not submit it, so it authorizes nothing:',
      );
      console.log(JSON.stringify(entered, null, 2));
    }
    return 0;
  }).pipe(failThrown);
};

const done: Command = (args) => {
  const handoff = flag(args, '--handoff');
  const [dirArg] = positional(args, 1);
  const dir = resolve(dirArg);
  if (!existsSync(dir)) throw new Error(`no session in ${dir}`);
  return Effect.gen(function* () {
    const info = yield* ensureServer;
    yield* call(info, 'api/done', {
      session: sessionId(dir),
      handoff: handoff === undefined ? undefined : resolve(handoff),
    });
    console.log('Marked the session done.');
    return 0;
  }).pipe(failThrown);
};

const log: Command = (args) => {
  const [dirArg] = positional(args, 1);
  return attempt(() => {
    const ended = allRounds(sessionDir(dirArg)).filter(
      ({ status }) => status === 'submitted' || status === 'closed',
    );
    console.log(ended.map(roundLog).join('\n'));
    return 0;
  });
};

const list: Command = (args) => {
  const onlyOpen = args[0] === '--open';
  positional(args, onlyOpen ? 1 : 0);
  return Effect.gen(function* () {
    const info = readServerInfo();
    const root = info && (yield* fromPromise(() => pageUrls(info, '')))[0];
    // A server from before tenants may still run, and only a new server adopts on its own.
    adoptSessions();
    const key = tenantKey(tenantOf(process.cwd()));
    for (const s of readSessions().filter(({ tenant }) => shows(key, tenant))) {
      const latest = latestRound(s.dir);
      if (!latest || (onlyOpen && latest.status !== 'open')) continue;
      const where = root ? `${root + sessionHref('', s)}\t${s.dir}` : s.dir;
      console.log(`${oneLine(s.topic)}\tround ${latest.n} ${latest.status}\t${where}`);
    }
    return 0;
  }).pipe(failThrown);
};

const open: Command = (args) => {
  const [dirArg] = positional(args, 1);
  return Effect.gen(function* () {
    const dir = sessionDir(dirArg);
    adoptSessions();
    yield* openPage(sessionPath(dir));
    return 0;
  }).pipe(failThrown);
};

export const commands: Commands = { round, wait, close, done, log, list, open };
