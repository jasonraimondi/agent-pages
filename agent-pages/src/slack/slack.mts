import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { which } from '../../hosts.mts';
import { isRecord } from '../../http.mts';
import { ensureHomeDir, home } from '../../store.mts';
import { Programs, ofThisMachine as programs } from '../secret/secret.mts';
import { Fault, type FaultKind } from './fault.mts';

const ANSWER_MS = 10_000;

/** `body` is null when it did not come whole or is no JSON. */
export type Reply = { res: Response; body: unknown };

export type Message = Record<string, unknown>;
export type Write = (message: object) => void;
/** One side of a talk. `take` gets each message of the process, and gives the fault that ends the talk if there is one. */
export type Speaker<A> = {
  take: (message: Message) => FaultKind | undefined;
  use: Effect.Effect<A, Fault>;
};

/** The two ways to Slack: its own address, and a `claude` process that has the connector. */
export class Slack extends Context.Service<
  Slack,
  {
    /** Sends one request with the key, or gives null for no answer. */
    post(url: string, key: string): Effect.Effect<Reply | null>;
    /** Runs one process for as long as `use` takes. The first fault ends both. */
    talk<A>(args: string[], speaker: (write: Write) => Speaker<A>): Effect.Effect<A, Fault>;
  }
>()('agent-pages/slack/Slack') {}

/** An error of `fetch` can quote the key, so it is dropped here. */
const post = (url: string, key: string) =>
  Effect.tryPromise(async (signal): Promise<Reply> => {
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      // Not a timeout around it all, because the status counts even when the body never ends.
      signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]),
      headers: { authorization: `Bearer ${key}` },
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

const SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;

function start<A>(args: string[], speaker: (write: Write) => Speaker<A>) {
  const over = Promise.withResolvers<FaultKind>();
  const child = spawn(program(), args, {
    cwd: emptyFolder(),
    env: environment(),
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const { take, use } = speaker((message) => child.stdin.write(`${JSON.stringify(message)}\n`));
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
  const end = () => {
    for (const name of SIGNALS) process.off(name, onSignal);
    process.off('exit', end);
    child.kill('SIGKILL');
  };
  // A process that hangs would outlive a server that a signal or an uncaught exception ends.
  const onSignal = (name: NodeJS.Signals) => {
    end();
    process.kill(process.pid, name);
  };
  for (const name of SIGNALS) process.once(name, onSignal);
  process.once('exit', end);
  return { use, over: over.promise, end };
}

const talk = <A,>(args: string[], speaker: (write: Write) => Speaker<A>) =>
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
