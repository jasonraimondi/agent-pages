import { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, assert, beforeEach, describe, it, vi } from '@effect/vitest';
import { Context, Effect, Exit, Fiber } from 'effect';
import { TestClock } from 'effect/testing';
import { look } from '../../slack/reader.ts';
import { Programs } from '../secret/secret.ts';
import { App } from './app.ts';
import { Fault, type FaultKind } from './fault.ts';
import { answerIn } from './problem.ts';
import { readSlack } from './reader.ts';
import {
  type Message,
  ofThisMachine,
  type Reply,
  Slack,
  type Speaker,
  type Write,
} from './slack.ts';

const KEY = 'xoxp-FAKE';
const PLACE = { address: 'http://127.0.0.1:9/', secret: 'A_KEY' };
const real = Context.get(ofThisMachine, Slack);
let folder: string;
const printed = vi.fn<(line: string) => void>();

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'slack-port-'));
  vi.stubEnv('AGENT_PAGES_HOME', folder);
  vi.stubEnv('AGENT_PAGES_SLACK_URL', 'http://127.0.0.1:9/');
  vi.stubEnv('AGENT_PAGES_SLACK_SECRET', '/tests/secret');
  vi.spyOn(console, 'error').mockImplementation(printed);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  printed.mockReset();
  rmSync(folder, { recursive: true });
});

/** A Slack that gives `reply` to each request, and whose process answers with what `says` gives for each message. */
const slackOf = ({
  reply = null,
  says = () => [],
}: {
  reply?: Reply | null;
  says?: (message: Message) => object[];
}) =>
  Slack.of({
    post: () => Effect.succeed(reply),
    talk: <A>(_args: string[], speaker: (write: Write) => Speaker<A>) =>
      Effect.callback<A, Fault>((resume) => {
        const { take, use } = speaker((message) => {
          for (const answer of says(message as Message)) {
            const kind = take(answer as Message);
            if (kind) resume(Effect.fail(new Fault({ kind })));
          }
        });
        resume(use);
      }),
  });

describe('a look', () => {
  const control = ({ request_id, request }: Message, status: string | null) => {
    const { subtype } = request as Message;
    const response =
      subtype === 'mcp_status' && status
        ? { mcpServers: [{ name: 'claude.ai Slack', status }] }
        : {};
    return [{ type: 'control_response', response: { request_id, response } }];
  };
  const lookAt = (status: string | null, limitMs = 90_000) =>
    readSlack(limitMs, null).pipe(
      Effect.provideService(Slack, slackOf({ says: (message) => control(message, status) })),
      Effect.flip,
      Effect.map(({ kind }) => kind),
    );

  it.effect('waits 20 seconds for a Slack that is not connected', () =>
    Effect.gen(function* () {
      for (const status of [null, 'pending']) {
        const fiber = yield* Effect.forkChild(lookAt(status));
        yield* TestClock.adjust(20_000);
        assert.isUndefined(fiber.pollUnsafe());
        yield* TestClock.adjust(200);
        assert.strictEqual(yield* Fiber.join(fiber), 'unconnected');
      }
      assert.strictEqual(yield* lookAt('needs-auth'), 'signedOut');
    }),
  );

  it.effect('is too slow at its limit', () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(lookAt('pending', 5_000));
      yield* TestClock.adjust(4_999);
      assert.isUndefined(fiber.pollUnsafe());
      yield* TestClock.adjust(1);
      assert.strictEqual(yield* Fiber.join(fiber), 'slow');
    }),
  );
});

describe('the process', () => {
  /** Runs a script in the place of `claude`, and ends with the first message of type `end`. */
  function talkWith(script: string, faults: Record<string, FaultKind> = {}, onTake = () => {}) {
    const [program, pidFile] = ['claude', 'pid'].map((name) => join(folder, name));
    writeFileSync(
      program,
      `#!/bin/sh\necho $$ > '${pidFile}.new'; mv '${pidFile}.new' '${pidFile}'\n${script}\n`,
      { mode: 0o755 },
    );
    vi.stubEnv('AGENT_PAGES_CLAUDE', program);
    const taken: unknown[] = [];
    const end = Promise.withResolvers<string>();
    const talk = real.talk([], () => ({
      take: ({ type }) => {
        taken.push(type);
        onTake();
        if (type === 'end') end.resolve('the end');
        return faults[String(type)];
      },
      use: Effect.promise(() => end.promise),
    }));
    return {
      talk,
      taken,
      pid: () => Number(readFileSync(pidFile, 'utf8')),
      hasRun: () => existsSync(pidFile),
    };
  }
  const isAlive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  const listeners = () =>
    ['SIGTERM', 'SIGINT', 'SIGHUP', 'exit'].map((name) => process.listenerCount(name));
  /** With `cat`, because a `printf` can write each line on its own, and a reader then gets the first one alone. */
  const lines = (...types: string[]) =>
    `/bin/cat <<'LINES'\n${types.map((type) => `{"type":"${type}"}\n`).join('')}LINES\nexec sleep 60`;

  it('takes all lines that come at once before it goes on, and the first of an end and a fault counts', async () => {
    const good = talkWith(lines('end', 'bad'), { bad: 'refused' });
    assert.strictEqual(await Effect.runPromise(good.talk), 'the end');
    assert.deepStrictEqual(good.taken, ['end', 'bad']);
    const bad = talkWith(lines('bad', 'end'), { bad: 'refused' });
    const { kind } = await Effect.runPromise(Effect.flip(bad.talk));
    assert.strictEqual(kind, 'refused');
  });

  it('is ended before the line after a fault is taken, so that it gets no further question', async () => {
    const kill = vi.spyOn(ChildProcess.prototype, 'kill');
    const killsAt: number[] = [];
    const { talk } = talkWith(lines('bad', 'next'), { bad: 'refused' }, () =>
      killsAt.push(kill.mock.calls.length),
    );
    await Effect.runPromise(Effect.flip(talk));
    assert.deepStrictEqual(killsAt, [0, 1]);
    assert.deepStrictEqual(kill.mock.calls[0], ['SIGKILL']);
  });

  it('may cut a line in the middle of a letter', async () => {
    const script = `printf '{"type":"\\303'; sleep 0.2; printf '\\251"}\\n{"type":"end"}\\n'; exec sleep 60`;
    const { talk, taken } = talkWith(script);
    await Effect.runPromise(talk);
    assert.deepStrictEqual(taken, ['é', 'end']);
  });

  it('that cannot start is a fault too, and no error that could quote something gets out', async () => {
    writeFileSync(join(folder, 'slack'), 'in the place of its folder');
    const error = await look(new AbortController().signal).catch((err: unknown) => err);
    assert.deepStrictEqual(error, new Fault({ kind: 'ended' }));
  });

  it('is gone after an interruption, with the handlers for the end of the server', async () => {
    const before = listeners();
    const { talk, pid, hasRun } = talkWith(`trap '' TERM; while :; do sleep 0.05; done`);
    const stop = new AbortController();
    const exit = Effect.runPromiseExit(talk, { signal: stop.signal });
    assert.deepStrictEqual(
      listeners(),
      before.map((count) => count + 1),
    );
    await vi.waitUntil(hasRun);
    stop.abort();
    assert.deepStrictEqual(listeners(), before);
    assert.isTrue(Exit.isFailure(await exit));
    await vi.waitUntil(() => !isAlive(pid()));
  });
});

describe('the key', () => {
  const programs = Programs.of({ print: () => Effect.succeed(KEY) });
  const appWith = (slack: typeof real) =>
    new App(PLACE, Context.make(Slack, slack).pipe(Context.add(Programs, programs)));
  const checked = async (app: App) => {
    app.check();
    await vi.waitUntil(() => app.view().kind !== 'asking');
    return app.view().kind;
  };

  it('is in no error, whatever fetch quotes and however it is printed', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.reject(new TypeError(`bad header ${KEY}`, { cause: KEY })),
    );
    const app = appWith(real);
    assert.strictEqual(await checked(app), 'silent');
    const error = await app.call('auth.test').catch((err: unknown) => err);
    const told = [
      inspect(error, { depth: null }),
      JSON.stringify(error),
      inspect(app),
      String(error),
    ];
    assert.include(told[0], 'silent');
    assert.isFalse(told.join().includes(KEY));
    assert.deepStrictEqual(printed.mock.calls, [
      ['slack app: no answer'],
      ['slack app: no answer'],
    ]);
  });

  it('works by the answer that the port gives', async () => {
    const scopes =
      'search:read.public,search:read.private,search:read.im,search:read.mpim,channels:history,groups:history,im:history,mpim:history,users:read,usergroups:read';
    const res = new Response(null, { headers: { 'x-oauth-scopes': scopes } });
    const body = { ok: true, user: 'robin', team: 'Shop', user_id: 'U00ROBIN' };
    assert.strictEqual(await checked(appWith(slackOf({ reply: { res, body } }))), 'works');
    assert.strictEqual(await checked(appWith(slackOf({ reply: { res, body: null } }))), 'silent');
  });

  it('waits at least a second and at most a day when Slack asks for a pause', () => {
    const pauses = ['0', '40', '9999999', 'soon'].map((seconds) => {
      const res = new Response(null, { status: 429, headers: { 'retry-after': seconds } });
      return answerIn('auth.test', { res, body: null }, 5).problem;
    });
    assert.deepStrictEqual(
      pauses,
      [1_005, 40_005, 86_400_005, 60_005].map((until) => ({ kind: 'paused', until })),
    );
  });
});
