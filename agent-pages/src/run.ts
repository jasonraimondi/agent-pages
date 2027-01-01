import { fstatSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';

/**
 * Runs one command as the whole process, which ends with the number that the command gives.
 * The first signal interrupts it, so that it gives back what it holds. The second of a kind ends the process at once.
 */
export function runCommand<E extends Error>(name: string, command: Effect.Effect<number, E>): void {
  let stoppedBy: number | undefined;
  // The command starts to run inside `runFork`, so a signal has to find its handler before that.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.once(signal, () => {
      stoppedBy = 128 + constants.signals[signal];
      // What is left then is output that the reader does not take.
      if (fiber.pollUnsafe()) process.exit(stoppedBy);
      fiber.interruptUnsafe();
    });
  }
  // Node ends a process that has nothing left to wait for, and would say 0 for a command that never finished.
  process.exitCode = 1;
  const fiber = Effect.runFork(command);
  fiber.addObserver((exit) => {
    if (stoppedBy !== undefined && !hasFailed(exit)) process.exit(stoppedBy);
    if (Exit.isSuccess(exit)) return afterOutput(() => process.exit(exit.value));
    console.error(`${name}: ${reasonOf(exit.cause)}`);
    process.exit(1);
  });
}

const hasFailed = (exit: Exit.Exit<number, Error>) =>
  Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause);

/** An expected failure tells its message. Anything else is a fault in the code, and the stack says where. */
function reasonOf(cause: Cause.Cause<Error>): string {
  const error = Cause.squash(cause);
  if (!(error instanceof Error)) return String(error);
  return Cause.hasFails(cause) ? error.message : (error.stack ?? error.message);
}

/** Turns what the code of a command throws into a failure, so that an agent reads its message and not a stack. */
export const failThrown = <A, E extends Error, R>(command: Effect.Effect<A, E, R>) =>
  Effect.catchDefect(command, (thrown) => Effect.fail(thrown as Error));

export const fromPromise = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (err) => err as Error });

/**
 * Writes a line to stdout and goes on once the reader has it. A reader that left is no fault of the command.
 * A file has no reader that can leave, and the stream would not tell when the disk took only a part.
 */
export const print = (text: string, printed?: () => void): Effect.Effect<void, Error> =>
  Effect.suspend(() => {
    const line = `${text}\n`;
    const done = Effect.try({
      try: () => {
        printed?.();
      },
      catch: (err) => err as Error,
    });
    if (fstatSync(1).isFile()) {
      return Effect.andThen(
        Effect.try({ try: () => writeFileSync(1, line), catch: (err) => err as Error }),
        done,
      );
    }
    return Effect.callback((resume) =>
      afterOutput((err) => resume(err ? Effect.void : done), line),
    );
  });

const notPrinted = ({ message }: Error) =>
  new Error(`this command did its work and could not print the result: ${message}`);

/**
 * Prints what `take` gives, and ends with 0, or with 1 when a file refuses the line, because the agent would take silence
 * for an answer. `take` can note that the agent heard it, so no signal comes in between.
 */
export const printTaken = (take: () => string | { text: string; printed: () => void }) =>
  Effect.uninterruptible(
    Effect.try({ try: take, catch: (err) => err as Error }).pipe(
      Effect.flatMap((result) =>
        Effect.mapError(
          typeof result === 'string' ? print(result) : print(result.text, result.printed),
          notPrinted,
        ),
      ),
      Effect.as(0),
    ),
  );

function afterOutput(next: (err?: Error | null) => void, text = ''): void {
  process.stdout.off('error', ignore).on('error', ignore);
  process.stdout.write(text, next);
}

const ignore = () => {};
