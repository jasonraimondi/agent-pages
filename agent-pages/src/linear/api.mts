import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { isRecord } from '../../http.mts';
import { type Endpoint, endpointOf, type Programs, readSecret } from '../secret/secret.mts';
import { Fault, RETRY_MS } from './problem.mts';

/** How long Linear has for an answer. */
export const ANSWER_MS = 10_000;
const MIN_PAUSE_MS = 60_000;
const MAX_PAUSE_MS = 24 * 60 * 60_000;

const endpoint = () => endpointOf('LINEAR', 'https://api.linear.app/graphql');

const readKey = Effect.fnUntraced(function* (from: Endpoint) {
  const key = yield* readSecret(from, 'LINEAR_READ_KEY');
  return /^[\x21-\x7e]+$/.test(key) ? key : null;
});

type Parse<T> = (data: Record<string, unknown>) => T;

/** Linear itself, and the key for it, which stays in here. */
export class Api {
  #key: string | null = null;

  /** Reads the key unless one is in memory, and says whether there is one. */
  hasKey = Effect.fnUntraced({ self: this }, function* () {
    this.#key ??= yield* readKey(endpoint());
    return this.#key !== null;
  });

  /** Reads the key again, and says whether there is one. The one before it serves until then. */
  readKeyAgain = Effect.fnUntraced({ self: this }, function* () {
    this.#key = yield* readKey(endpoint());
    return this.#key !== null;
  });

  ask<T>(query: string, variables: object, parse: Parse<T>): Effect.Effect<T, Fault, Programs> {
    const to = endpoint();
    const send = Effect.gen({ self: this }, function* () {
      this.#key ??= yield* readKey(to);
      if (!this.#key) return yield* new Fault({ kind: 'unreadable' });
      const data = yield* post(to.url, this.#key, { query, variables });
      return yield* Effect.try({ try: () => parse(data), catch: silent });
    });
    const isRefused = ({ kind }: Fault) => kind === 'refused';
    return Effect.catchIf(send, isRefused, () => {
      // The user can have put a new key in the place of the one in memory.
      this.#key = null;
      return send;
    });
  }
}

const silent = () => new Fault({ kind: 'silent' });

/** Sends one query. An error of `fetch` can quote the key, so it is dropped here. */
const post = Effect.fnUntraced(function* (url: string, key: string, body: object) {
  const { res, text } = yield* Effect.tryPromise(async (signal) => {
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { 'content-type': 'application/json', authorization: key },
      body: JSON.stringify(body),
    });
    return { res, text: await res.text() };
  }).pipe(
    Effect.timeout(ANSWER_MS),
    Effect.catch(() => {
      console.error('linear: no answer');
      return Effect.fail(silent());
    }),
  );
  const answer = parseJson(text);
  const names = errorsOf(answer);
  if (res.ok && names.length === 0 && isRecord(answer) && isRecord(answer.data)) return answer.data;
  const kind = kindOf(res.status, names);
  console.error(`linear: ${kind}, status ${res.status}`);
  return yield* new Fault({
    kind,
    ...(kind === 'paused' && { until: (yield* Clock.currentTimeMillis) + pauseOf(res) }),
    isOfQuery: kind === 'silent' && names.length > 0,
  });
});

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** What Linear calls its errors. Its documentation names a `code`, and its own SDK reads a `type`. */
const errorsOf = (body: unknown): unknown[] =>
  isRecord(body) && Array.isArray(body.errors)
    ? body.errors.flatMap((error) =>
        isRecord(error) && isRecord(error.extensions)
          ? [error.extensions.code, error.extensions.type]
          : [undefined],
      )
    : [];

function kindOf(status: number, names: unknown[]) {
  const isNamed = (...known: string[]) => known.some((name) => names.includes(name));
  if (status === 429 || isNamed('RATELIMITED', 'ratelimited')) return 'paused';
  if (status === 401 || isNamed('AUTHENTICATION_ERROR', 'authentication error')) return 'refused';
  return 'silent';
}

/** How long Linear asks to wait. Never less than a minute, because the pages ask again as soon as it is over. */
function pauseOf(res: Response): number {
  const seconds = Number(res.headers.get('retry-after') ?? NaN);
  return Number.isFinite(seconds)
    ? Math.min(Math.max(seconds * 1000, MIN_PAUSE_MS), MAX_PAUSE_MS)
    : RETRY_MS.at(-1)!;
}
