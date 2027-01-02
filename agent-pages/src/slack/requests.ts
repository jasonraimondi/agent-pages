import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import type { App } from './app.ts';
import { Fault } from './fault.ts';
import type { Answer, Method, Paged } from './methods.ts';
import { KeyFault } from './problem.ts';
import type { Slack } from './slack.ts';

export const hasMoreIn = ({ has_more, page_limit_reached, response_metadata: meta }: Paged) =>
  Boolean(has_more || page_limit_reached || meta?.next_cursor || meta?.page_limit_reached);
export const hasWarningIn = ({ warning, response_metadata: meta }: Paged) =>
  Boolean(warning || meta?.warnings?.length);

/** The requests of one look, which wait together when Slack asks for a pause. */
export class Requests {
  #app: App;
  #deadline: number;
  /** Why Slack no longer takes the key, when it refused it during the look. */
  keyProblem: 'refused' | 'expires' | undefined;

  constructor(app: App, deadline: number) {
    this.#app = app;
    this.#deadline = deadline;
  }

  /** Fails with a pause that lasts past the deadline, or with any when it may not wait. */
  ask<M extends Method>(
    method: M,
    args: Record<string, unknown>,
    { mayWait = true } = {},
  ): Effect.Effect<Answer<M>, KeyFault | Fault, Slack> {
    return Effect.gen({ self: this }, function* () {
      for (;;) {
        const now = yield* Clock.currentTimeMillis;
        const until = this.#app.pausedUntil;
        if (until > now && (!mayWait || until >= this.#deadline)) {
          return yield* new KeyFault({ problem: { kind: 'paused', until } });
        }
        if (now >= this.#deadline) return yield* new Fault({ kind: 'slow' });
        if (until > now) {
          yield* Effect.sleep(until - now);
          continue;
        }
        const answer = yield* this.#app.ask(method, args).pipe(
          Effect.catchTag('KeyFault', (fault) => {
            const { kind } = fault.problem;
            if (kind === 'refused' || kind === 'expires') this.keyProblem = kind;
            return kind === 'paused' ? Effect.succeed(null) : Effect.fail(fault);
          }),
        );
        if (answer) return answer;
      }
    });
  }
}
