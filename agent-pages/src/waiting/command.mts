import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { print } from '../run.mts';

const LOOK_AGAIN_MS = 250;

/** What a wait found: the text for the agent, and the exit code that says how it ended. */
export type News = { text: string; code: number };

/** Runs what reads files and can refuse. */
export const attempt = <A,>(run: () => A) => Effect.try({ try: run, catch: (err) => err as Error });

const notPrinted = ({ message }: Error) =>
  new Error(
    `this wait took an answer and could not print it: ${message}. Run ea-page next or grill-page log to find that again`,
  );

/**
 * Takes the news that `claim` finds, prints it, and gives its exit code, or null when there is none.
 * No signal comes in between, because no other wait prints what this one has taken.
 */
export const tell = (claim: () => News | null) =>
  Effect.uninterruptible(
    Effect.gen(function* () {
      const news = yield* attempt(claim);
      if (!news) return null;
      yield* Effect.mapError(print(news.text), notPrinted);
      return news.code;
    }),
  );

/** Runs `look` until it gives an exit code. Once `seconds` are over, it says what is `pending` and gives 2. */
export const untilNews = Effect.fnUntraced(function* <E, R>(
  seconds: number,
  pending: () => string,
  look: Effect.Effect<number | null, E, R>,
) {
  const deadline = (yield* Clock.currentTimeMillis) + seconds * 1000;
  for (;;) {
    const code = yield* look;
    if (code !== null) return code;
    if ((yield* Clock.currentTimeMillis) >= deadline) {
      yield* attempt(() => console.error(pending()));
      return 2;
    }
    yield* Effect.sleep(LOOK_AGAIN_MS);
  }
});
