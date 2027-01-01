import { inspect } from 'node:util';
import { afterEach, assert, beforeEach, describe, it, vi } from '@effect/vitest';
import { Cause, Effect, Fiber } from 'effect';
import { TestClock } from 'effect/testing';
import { Programs } from '../secret/secret.mts';
import { Api } from './api.mts';

const KEY = 'lin_api_FAKE';
const answers = { data: { teams: 'all' } };
const printed = vi.fn<(line: string) => void>();

beforeEach(() => {
  vi.stubEnv('AGENT_PAGES_LINEAR_URL', 'http://127.0.0.1:9/');
  vi.stubEnv('AGENT_PAGES_LINEAR_SECRET', '/tests/secret');
  vi.spyOn(console, 'error').mockImplementation(printed);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  printed.mockReset();
});

/** A Linear that gives each of `replies` once, and a program that gives each of `keys` once. */
function setUp(keys: string[], replies: ((init: RequestInit) => Promise<Response>)[]) {
  const sent: unknown[] = [];
  const ran: string[] = [];
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    sent.push(new Headers(init.headers).get('authorization'));
    return replies.shift()!(init);
  });
  const programs = Programs.of({
    print: (program, name) =>
      Effect.sync(() => {
        ran.push(`${program} ${name}`);
        return keys.shift()!;
      }),
  });
  const api = new Api();
  const ask = Effect.suspend(() => api.ask('query', {}, (data) => data.teams));
  return { sent, ran, ask: Effect.provideService(ask, Programs, programs) };
}

const reply =
  (status: number, body: unknown = {}, headers = {}) =>
  async () =>
    new Response(JSON.stringify(body), { status, headers });

describe('the port to Linear', () => {
  it.effect('reads the key once more after a refusal, and not after the second one', () =>
    Effect.gen(function* () {
      const { sent, ran, ask } = setUp(
        ['OLD\n', `${KEY}\n`],
        [reply(401), reply(200, answers), reply(200, answers)],
      );
      assert.deepStrictEqual([yield* ask, yield* ask], ['all', 'all']);
      assert.deepStrictEqual(sent, ['OLD', KEY, KEY]);
      assert.deepStrictEqual(ran, Array(2).fill('/tests/secret LINEAR_READ_KEY'));
      const refused = setUp(['OLD', KEY], [reply(401), reply(401)]);
      const { kind } = yield* Effect.flip(refused.ask);
      assert.deepStrictEqual([kind, refused.ran.length, refused.sent.length], ['refused', 2, 2]);
    }),
  );

  it.effect('gives up after 10 seconds and ends the request', () =>
    Effect.gen(function* () {
      let signal: AbortSignal | null | undefined;
      const { ask } = setUp(
        [KEY],
        [
          (init) => {
            signal = init.signal;
            return new Promise(() => {});
          },
        ],
      );
      const fiber = yield* Effect.forkChild(Effect.flip(ask));
      yield* TestClock.adjust(9_999);
      assert.deepStrictEqual([signal?.aborted, fiber.pollUnsafe()], [false, undefined]);
      yield* TestClock.adjust(1);
      assert.strictEqual((yield* Fiber.join(fiber)).kind, 'silent');
      assert.isTrue(signal?.aborted);
      assert.deepStrictEqual(printed.mock.calls, [['linear: no answer']]);
    }),
  );

  it.effect('counts a pause from the moment of the answer', () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(5_000);
      const { ask } = setUp([KEY], [reply(429, {}, { 'retry-after': '120' })]);
      const { kind, until } = yield* Effect.flip(ask);
      assert.deepStrictEqual([kind, until], ['paused', 125_000]);
    }),
  );

  it.effect('tells no key, whatever fails and however it is printed', () =>
    Effect.gen(function* () {
      const quoting = () => Promise.reject(new TypeError(`bad header ${KEY}`, { cause: KEY }));
      const { ask } = setUp([KEY], [quoting, reply(500, { errors: [{ message: KEY }] })]);
      for (const line of ['linear: no answer', 'linear: silent, status 500']) {
        const cause = yield* Effect.flip(Effect.sandbox(ask));
        const told = [Cause.pretty(cause), inspect(cause, { depth: null }), JSON.stringify(cause)];
        assert.include(told[0], 'silent');
        assert.isFalse(told.join().includes(KEY));
        assert.strictEqual(printed.mock.lastCall?.[0], line);
      }
    }),
  );
});
