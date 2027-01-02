import { execFile } from 'node:child_process';
import { join } from 'node:path';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import { tied } from '../child.ts';

const READ_MS = 10_000;

/** Prints the real keys. */
export const secretProgram = join(import.meta.dirname, '..', '..', '..', 'bin', 'secret');

/** Where a service answers, and the program that prints the key for it. Without a program there is no key. */
export type Endpoint = { url: string; program: string | undefined };

/**
 * `AGENT_PAGES_<service>_URL` names another address for tests. The program then comes from the tests too, in
 * `AGENT_PAGES_<service>_SECRET`, so a changed address never gets the real key.
 */
export function endpointOf(service: 'LINEAR' | 'SLACK', address: string): Endpoint {
  const url = process.env[`AGENT_PAGES_${service}_URL`];
  return url
    ? { url, program: process.env[`AGENT_PAGES_${service}_SECRET`] }
    : { url: address, program: secretProgram };
}

/** Runs a program with the name of a secret. It gives what the program printed, or nothing for whatever goes wrong. */
export class Programs extends Context.Service<
  Programs,
  { print(program: string, name: string): Effect.Effect<string> }
>()('agent-pages/secret/Programs') {}

export const ofThisMachine = Programs.of({
  print: (program, name) =>
    Effect.callback((resume) => {
      // The agent whose command started the server can lack the folder of Homebrew, where `op` is.
      const PATH = `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin`;
      // With its cache on, `op` leaves a process behind.
      const env = { ...process.env, PATH, OP_CACHE: 'false' };
      const options = { env, timeout: READ_MS, killSignal: 'SIGKILL' } as const;
      const child = execFile(program, [name], options, (err, stdout) => {
        end();
        // The error holds what the program printed, so it goes no further.
        resume(Effect.succeed(err ? '' : stdout));
      });
      const end = tied(child);
      return Effect.sync(end);
    }),
});

/**
 * Runs the program once and gives the key, or nothing when there is none. It keeps no key and never tries again, so a
 * caller that forgets its key pays for another run.
 */
export const readSecret = Effect.fnUntraced(function* ({ program }: Endpoint, name: string) {
  return program ? (yield* (yield* Programs).print(program, name)).trim() : '';
});
