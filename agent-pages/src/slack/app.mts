import * as Clock from 'effect/Clock';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { endpointOf, type Programs, readSecret } from '../secret/secret.mts';
import {
  KEEPS_KEY,
  KeyFault,
  type Outcome,
  type Owner,
  ownerIn,
  problemOfKey,
} from './problem.mts';
import { Slack } from './slack.mts';

/** What Slack may be asked. The key can do more than this, so nothing that writes or marks as read may get in here. */
export const METHODS = ['auth.test'] as const;
type Method = (typeof METHODS)[number];

const ASK_AGAIN_MS = 1_000;

type State = Outcome | { kind: 'unchecked' | 'asking' };

/**
 * The key of the user's own Slack app, and what came of its last check. Only `check()` reads it. The key stays in memory
 * while it works, until `stop()`. `place` is the address of Slack and the name of the key.
 */
export class App {
  #place: { address: string; secret: string };
  #ports: Context.Context<Programs | Slack>;
  #key: string | null = null;
  #readAt = 0;
  #state: State = { kind: 'unchecked' };
  #running: AbortController | null = null;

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
    if (this.view().canCheck) void this.#check();
  }

  /** Ends a check, and forgets the key. A pause that Slack asked for stays. */
  stop(): void {
    this.#running?.abort();
    this.#running = null;
    this.#key = null;
    if (this.#state.kind !== 'paused') this.#state = { kind: 'unchecked' };
  }

  /** Asks Slack with the key in memory. */
  call(method: Method): Promise<Owner> {
    return Effect.runPromiseWith(this.#ports)(this.#ask(method));
  }

  async #check(): Promise<void> {
    const running = new AbortController();
    this.#running = running;
    this.#state = { kind: 'asking' };
    const result = await Effect.runPromiseWith(this.#ports)(this.#outcome(), {
      signal: running.signal,
    }).catch((err): Outcome => (err instanceof KeyFault ? err.problem : { kind: 'silent' }));
    // A check that `stop()` ended comes here too, and another one can run by now.
    if (this.#running !== running) return;
    this.#running = null;
    this.#state = result;
    if (!KEEPS_KEY[result.kind]) this.#key = null;
  }

  #endpoint = () => endpointOf('SLACK', this.#place.address);

  #outcome = Effect.fnUntraced({ self: this }, function* () {
    if (!this.#key) {
      this.#key = yield* this.#readKey();
      this.#readAt = yield* Clock.currentTimeMillis;
    }
    const owner = yield* this.#ask('auth.test');
    return { kind: 'works', ...owner, readAt: this.#readAt } satisfies Outcome;
  });

  #readKey = Effect.fnUntraced({ self: this }, function* () {
    const { secret } = this.#place;
    // With its cache on, `op` leaves a process behind.
    const setting = { killSignal: 'SIGKILL', env: { OP_CACHE: 'false' } } as const;
    const key = yield* readSecret(this.#endpoint(), secret, setting);
    const problem = problemOfKey(key, secret);
    return problem ? yield* new KeyFault({ problem }) : key;
  });

  #ask = Effect.fnUntraced({ self: this }, function* (method: Method) {
    if (!METHODS.includes(method)) throw new Error('this method of Slack is not on the list');
    if (!this.#key) {
      return yield* new KeyFault({ problem: { kind: 'unreadable', field: this.#place.secret } });
    }
    const reply = yield* (yield* Slack).post(this.#endpoint().url + method, this.#key);
    if (!reply) {
      console.error('slack app: no answer');
      return yield* new KeyFault({ problem: { kind: 'silent' } });
    }
    const found = ownerIn(reply, yield* Clock.currentTimeMillis);
    if (!('kind' in found)) return found;
    console.error(`slack app: ${found.kind}, status ${reply.res.status}`);
    return yield* new KeyFault({ problem: found });
  });
}
