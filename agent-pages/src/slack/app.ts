import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { endpointOf, type Programs, readSecret } from '../secret/secret.ts';
import { type Answer, type Method, METHODS } from './methods.ts';
import { answerIn, KEEPS_KEY, KeyFault, type Outcome, problemOfKey } from './problem.ts';
import { type Body, Slack } from './slack.ts';

const ASK_AGAIN_MS = 1_000;

type Args = Record<string, unknown>;

type State = Outcome | { kind: 'unchecked' | 'asking' };

/** Slack takes JSON for the search alone. A form with a charset can bring a warning, which counts as a doubt about the answer. */
const bodyOf = (method: Method, args: Args): Body =>
  method === 'assistant.search.context'
    ? { type: 'application/json; charset=utf-8', text: JSON.stringify(args) }
    : {
        type: 'application/x-www-form-urlencoded',
        text: `${new URLSearchParams(args as Record<string, string>)}`,
      };

/**
 * The key of the user's own Slack app, and what came of its last check. Only `check()` and `me()` read it. The key stays in
 * memory while it works, until `stop()`. `place` is the address of Slack and the name of the key.
 */
export class App {
  #place: { address: string; secret: string };
  #ports: Context.Context<Programs | Slack>;
  #key: string | null = null;
  #readAt = 0;
  #state: State = { kind: 'unchecked' };
  #running: AbortController | null = null;
  #checked: Promise<Outcome> = Promise.resolve({ kind: 'silent' });
  #me = '';
  /** When Slack takes requests again, after it asked for a pause. */
  pausedUntil = 0;

  constructor(
    place: { address: string; secret: string },
    ports: Context.Context<Programs | Slack>,
  ) {
    this.#place = place;
    this.#ports = ports;
  }

  view() {
    const now = Date.now();
    const pause = this.#state.kind === 'paused' ? Math.max(this.#state.until - now, 0) : 0;
    return {
      ...this.#state,
      canCheck: !this.#running && pause === 0,
      askAgainIn: this.#running ? ASK_AGAIN_MS : pause || undefined,
    };
  }

  /** Begins a check, unless one runs or Slack asked for a pause. */
  check(): void {
    if (this.view().canCheck) this.#checked = this.#check();
  }

  /** The id of whoever the key belongs to, from the check that runs or a new one. Throws a `KeyFault` when the key does not work. */
  async me(): Promise<string> {
    this.check();
    const outcome = await this.#checked;
    if (outcome.kind !== 'works') throw new KeyFault({ problem: outcome });
    return this.#me;
  }

  /** Ends a check, and forgets the key. A pause that Slack asked for stays. */
  stop(): void {
    this.#running?.abort();
    this.#running = null;
    this.#key = null;
    if (this.#state.kind !== 'paused') this.#state = { kind: 'unchecked' };
  }

  call<M extends Method>(method: M, args?: Args): Promise<Answer<M>> {
    return Effect.runPromiseWith(this.#ports)(this.ask(method, args));
  }

  async #check(): Promise<Outcome> {
    const running = new AbortController();
    this.#running = running;
    this.#state = { kind: 'asking' };
    const result = await Effect.runPromiseWith(this.#ports)(this.#outcome(), {
      signal: running.signal,
    }).catch((err): Outcome => (err instanceof KeyFault ? err.problem : { kind: 'silent' }));
    // A check that `stop()` ended comes here too, and another one can run by now.
    if (this.#running !== running) return result;
    this.#running = null;
    this.#state = result;
    if (!KEEPS_KEY[result.kind]) this.#key = null;
    return result;
  }

  #endpoint = () => endpointOf('SLACK', this.#place.address);

  #outcome = Effect.fnUntraced({ self: this }, function* () {
    if (!this.#key) {
      this.#key = yield* this.#readKey();
      this.#readAt = yield* Clock.currentTimeMillis;
    }
    const { user, team, user_id } = yield* this.ask('auth.test');
    this.#me = user_id;
    return { kind: 'works', user, team, readAt: this.#readAt } satisfies Outcome;
  });

  #readKey = Effect.fnUntraced({ self: this }, function* () {
    const { secret } = this.#place;
    const key = yield* readSecret(this.#endpoint(), secret);
    const problem = problemOfKey(key, secret);
    return problem ? yield* new KeyFault({ problem }) : key;
  });

  /** Asks Slack with the key in memory. */
  ask<M extends Method>(method: M, args?: Args): Effect.Effect<Answer<M>, KeyFault, Slack> {
    return Effect.gen({ self: this }, function* () {
      if (!METHODS.includes(method)) throw new Error('this method of Slack is not on the list');
      const key = this.#key;
      if (!key) {
        return yield* new KeyFault({ problem: { kind: 'unreadable', field: this.#place.secret } });
      }
      const url = this.#endpoint().url + method;
      const reply = yield* (yield* Slack).post(url, key, args && bodyOf(method, args));
      if (!reply) {
        console.error('slack app: no answer');
        return yield* new KeyFault({ problem: { kind: 'silent' } });
      }
      const found = answerIn(method, reply, yield* Clock.currentTimeMillis);
      if (!found.problem) return found.answer;
      const { problem } = found;
      if (problem.kind === 'paused') {
        this.pausedUntil = Math.max(this.pausedUntil, problem.until);
      }
      // A check settles this by itself. A key that was read since is not the one that Slack refused.
      const isGone = problem.kind === 'refused' || problem.kind === 'expires';
      if (isGone && !this.#running && key === this.#key) {
        this.#key = null;
        this.#state = problem;
      }
      console.error(`slack app: ${problem.kind}, status ${reply.res.status}`);
      return yield* new KeyFault({ problem });
    });
  }
}
