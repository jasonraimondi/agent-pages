import { execFile } from 'node:child_process';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { isRecord } from '../../http.mts';

/** What a program printed. `code` is null when it did not run or did not end in time. */
export type Answer = { code: number | null; stdout: string; stderr: string };
export type Exec = (bin: string, args: string[]) => Promise<Answer>;

type Limit = { timeoutMs: number; killSignal: 'SIGTERM' | 'SIGKILL' };

/** The exit code with which `hc` says that it knows no such terminal. */
export const NOT_FOUND = 3;
const LOOK_AGAIN_MS = 250;
/** The states of an agent, or of a record of its work, in which nothing goes on. */
export const OVER = new Set(['idle', 'done', 'error']);
export const SHELLS = new Set(['zsh', 'bash', 'sh', 'fish', 'nu', 'dash', 'ksh', 'login']);

export const runProgram = (bin: string, args: string[], { timeoutMs, killSignal }: Limit) =>
  Effect.callback<Answer>((resume) => {
    const child = execFile(
      bin,
      args,
      { timeout: timeoutMs, killSignal, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const code = err ? (typeof err.code === 'number' ? err.code : null) : 0;
        resume(Effect.succeed({ code, stdout, stderr }));
      },
    );
    return Effect.sync(() => {
      child.kill('SIGKILL');
    });
  });

export type Terminal = {
  address: string;
  status: string | null;
  program: string | null;
  labels: Record<string, unknown>;
  /** What still runs in it. A record that this file does not understand counts as one. */
  running: string[];
};

/** A live terminal, null when there is none, or undefined when Herdr does not say. */
export type Found = Terminal | null | undefined;

export function parseAnswer(text: string): Record<string, unknown> | null {
  try {
    const answer: unknown = JSON.parse(text);
    return isRecord(answer) ? answer : null;
  } catch {
    return null;
  }
}

function runningIn(records: unknown): string[] {
  if (!isRecord(records)) return ['something'];
  return Object.entries(records).flatMap(([name, record]) => {
    if (!isRecord(record)) return [name];
    if (OVER.has(String(record.state))) return [];
    return [typeof record.title === 'string' ? record.title : name];
  });
}

function parseTerminal({ code, stdout }: Answer): Found {
  if (code === NOT_FOUND) return null;
  const found = code === 0 && parseAnswer(stdout);
  if (!found || typeof found.address !== 'string') return undefined;
  if (found.state !== 'live') return found.state === 'finished' ? null : undefined;
  const { address, status, foreground, labels, records = {} } = found;
  return {
    address,
    status: isRecord(status) ? String(status.state) : null,
    program: isRecord(foreground) && typeof foreground.name === 'string' ? foreground.name : null,
    labels: isRecord(labels) ? labels : {},
    // Herdr leaves the records out when there are none.
    running: runningIn(records),
  };
}

function parseList({ code, stdout }: Answer): unknown[] | undefined {
  const listed = code === 0 && parseAnswer(stdout);
  return listed && Array.isArray(listed.terminals) ? listed.terminals : undefined;
}

/** The number of the handover for which the page started a terminal, or 0 when it was for none. */
export const startedAfter = ({ labels }: Terminal) => Number(labels['ea.handover'] ?? 0);

export const isOwn = (terminal: Found, id: string): terminal is Terminal =>
  terminal?.labels['ea.desk'] === id && terminal.labels['ea.by'] === 'page';

/** What the launcher asks of Herdr. An `Error` is a program that could not even be started. */
export class Herdr extends Context.Service<
  Herdr,
  {
    terminal(address: string): Effect.Effect<Found, Error>;
    /** The live terminal that the page started for a desk after handover `h`, or after any. */
    startedFor(id: string, h: number | 'any'): Effect.Effect<Found, Error>;
    /** The live terminals that a terminal started, which end with it, or undefined when Herdr does not say. */
    childrenOf(address: string): Effect.Effect<string[] | undefined, Error>;
    /** Ends a terminal. False when it has not surely ended within `ms`. */
    end(address: string, ms: number): Effect.Effect<boolean, Error>;
    run(args: string[]): Effect.Effect<Answer, Error>;
    /** The spaces as Herdr lists them, or undefined when it does not. */
    spaces(): Effect.Effect<string | undefined, Error>;
  }
>()('agent-pages/herdr/Herdr') {}

/** Herdr as its commands `hc` and `herdr-app` show it. */
export function herdrBy(exec: Exec, find: (name: string) => string | undefined) {
  const ask = (name: string, args: string[]): Effect.Effect<Answer, Error> =>
    Effect.suspend(() => {
      const bin = find(name);
      if (!bin) return Effect.succeed({ code: null, stdout: '', stderr: '' });
      return Effect.tryPromise({ try: () => exec(bin, args), catch: (err) => err as Error });
    });
  const hc = (...args: string[]) => ask('hc', args);
  const terminal = (address: string) => Effect.map(hc('get', address, '--json'), parseTerminal);

  return Herdr.of({
    terminal,
    startedFor: Effect.fnUntraced(function* (id, h) {
      const listed = parseList(yield* hc('ls', '--label', `ea.desk=${id}`, '--json'));
      if (!listed) return undefined;
      const found = yield* Effect.forEach(
        listed,
        (t) =>
          isRecord(t) && typeof t.address === 'string'
            ? terminal(t.address)
            : Effect.succeed(undefined),
        { concurrency: 'unbounded' },
      ).pipe(Effect.catch(() => Effect.succeed([undefined])));
      if (found.includes(undefined)) return undefined;
      return found.find((t) => t && (h === 'any' || startedAfter(t) === h)) ?? null;
    }),
    childrenOf: (address) =>
      Effect.map(hc('ls', '--json'), (answer) =>
        parseList(answer)
          ?.filter(isRecord)
          .filter((t) => t.parent === address)
          .map((t) => String(t.address)),
      ),
    end: Effect.fnUntraced(function* (address, ms) {
      yield* hc('kill', address, '--json');
      const deadline = (yield* Clock.currentTimeMillis) + ms;
      let left = yield* terminal(address);
      while (left !== null && (yield* Clock.currentTimeMillis) < deadline) {
        yield* Effect.sleep(LOOK_AGAIN_MS);
        left = yield* terminal(address);
      }
      if (left !== null) return false;
      yield* hc('rm', address, '--json');
      return true;
    }),
    run: (args) => hc('run', ...args),
    spaces: () =>
      Effect.map(ask('herdr-app', ['ls']), ({ code, stdout }) => (code === 0 ? stdout : undefined)),
  });
}
