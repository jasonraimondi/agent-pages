import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { which } from '../../hosts.ts';
import { isRecord } from '../../http.ts';
import { ensureHomeDir, home } from '../../store.ts';
import { tied } from '../child.ts';
import { Programs, ofThisMachine as programs } from '../secret/secret.ts';
import { Fault, type FaultKind } from './fault.ts';

const ANSWER_MS = 10_000;

/** `body` is null when it did not come whole or is no JSON. */
export type Reply = { res: Response; body: unknown };
export type Body = { type: string; text: string };

export type Message = Record<string, unknown>;
export type Write = (message: object) => void;
/** One side of a talk. `take` gets each message of the process, and gives the fault that ends the talk if there is one. */
export type Speaker<A> = {
  take: (message: Message) => FaultKind | undefined;
  use: Effect.Effect<A, Fault>;
};

/** The ways out: the address of Slack, and a `claude` process, with the connector or to judge what Slack gave. */
export class Slack extends Context.Service<
  Slack,
  {
    /** Sends one request with the key, or gives null for no answer. */
    post(url: string, key: string, body?: Body): Effect.Effect<Reply | null>;
    /** Runs one process for as long as `use` takes. The first fault ends both. */
    talk<A>(args: string[], speaker: (write: Write) => Speaker<A>): Effect.Effect<A, Fault>;
  }
>()('agent-pages/slack/Slack') {}

/** An error of `fetch` can quote the key, so it is dropped here. */
const post = (url: string, key: string, body?: Body) =>
  Effect.tryPromise(async (signal): Promise<Reply> => {
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      // Not a timeout around it all, because the status counts even when the body never ends.
      signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]),
      headers: { authorization: `Bearer ${key}`, ...(body && { 'content-type': body.type }) },
      body: body?.text,
    });
    return { res, body: await res.json().catch(() => null) };
  }).pipe(Effect.orElseSucceed(() => null));

/** Where the program is. The server can lack the folder in its `PATH`. A test names a stand-in. */
const program = () =>
  process.env.AGENT_PAGES_CLAUDE ?? which('claude') ?? join(homedir(), '.local', 'bin', 'claude');

function environment(): NodeJS.ProcessEnv {
  const { USER, TMPDIR } = process.env;
  return {
    HOME: homedir(),
    PATH: '/usr/bin:/bin',
    ...(USER && { USER }),
    ...(TMPDIR && { TMPDIR }),
  };
}

function emptyFolder(): string {
  ensureHomeDir();
  const folder = join(home(), 'slack');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** JSON leaves U+2028 and U+2029 as they are, and a program that reads with `readline` would end the line there. */
const lineOf = (message: object) =>
  JSON.stringify(message).replace(/[\u2028\u2029]/g, (letter) =>
    letter === '\u2028' ? '\\u2028' : '\\u2029',
  );

function start<A>(args: string[], speaker: (write: Write) => Speaker<A>) {
  const over = Promise.withResolvers<FaultKind>();
  const child = spawn(program(), args, {
    cwd: emptyFolder(),
    env: environment(),
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const { take, use } = speaker((message) => child.stdin.write(`${lineOf(message)}\n`));
  child.on('error', () => over.resolve('missing'));
  child.on('close', () => over.resolve('ended'));
  child.stdin.on('error', () => {});
  let rest = '';
  // Not with `readline`, which also breaks a line at characters that JSON leaves in the text of a message.
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop()!;
    for (const line of lines) {
      const message = parseJson(line);
      const fault = isRecord(message) ? take(message) : undefined;
      if (!fault) continue;
      over.resolve(fault);
      // At once, so that an answer in the same chunk brings no further question to it.
      child.kill('SIGKILL');
    }
  });
  return { use, over: over.promise, end: tied(child) };
}

const talk = <A>(args: string[], speaker: (write: Write) => Speaker<A>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => start(args, speaker)),
    ({ use, over }) =>
      Effect.raceFirst(
        use,
        Effect.flatMap(
          Effect.promise(() => over),
          (kind) => Effect.fail(new Fault({ kind })),
        ),
      ),
    ({ end }) => Effect.sync(end),
  );

export const ofThisMachine = Context.make(Slack, Slack.of({ post, talk })).pipe(
  Context.add(Programs, programs),
);
