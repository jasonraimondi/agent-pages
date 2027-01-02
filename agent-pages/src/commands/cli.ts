import * as Effect from 'effect/Effect';
import { stopRunning } from '../../client.ts';
import { HttpError } from '../../http.ts';
import { runCommand } from '../run.ts';
import { positional, UsageError } from './arguments.ts';

/**
 * Reads its arguments and the files that they name at once, and throws when they are wrong. The rest is in the Effect.
 * So a signal still ends a command that reads from a terminal or a pipe.
 */
export type Command = (args: string[]) => Effect.Effect<number, Error>;
export type Commands = Record<string, Command>;

/**
 * Runs one command of a page and exits with its code. `stop` and `serve` are the same for each page, and a program
 * without a server lacks them.
 */
export async function runCli(
  name: string,
  usage: string,
  load: () => Promise<Commands>,
  { hasServer = true } = {},
): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const help: Command = () =>
    Effect.as(
      Effect.sync(() => console.log(usage)),
      0,
    );
  const shared: Commands = {
    '-h': help,
    '--help': help,
    ...(hasServer && {
      stop: (rest: string[]) => {
        positional(rest, 0);
        return Effect.as(stopRunning, 0);
      },
    }),
  };
  const isServe = hasServer && command === 'serve';
  const isShared = !command || isServe || Object.hasOwn(shared, command);
  const commands = isShared ? shared : await load();
  const explain = (err: UsageError) =>
    Effect.sync(() => {
      console.error(`${name}: ${err.message}`);
      console.error(usage);
      return 64;
    });
  let found: Effect.Effect<number, Error>;
  try {
    if (isServe) {
      positional(args, 0);
      await import('../../serve.ts');
      return;
    }
    if (!command) throw new UsageError('no command');
    if (!Object.hasOwn(commands, command)) throw new UsageError(`unknown command ${command}`);
    found = commands[command](args);
  } catch (err) {
    found = Effect.fail(err as Error);
  }
  runCommand(
    name,
    Effect.catchIf(found, (err) => err instanceof UsageError, explain),
  );
}

/** Prints what a push that went through should have said. It never fails, because the agent would push again. */
export function printWarnings(warnings: () => string[]): void {
  try {
    for (const warning of warnings()) console.error(`warning: ${warning}`);
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
  }
}
