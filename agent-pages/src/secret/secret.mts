import { execFile, type ExecFileOptions } from 'node:child_process';
import { join } from 'node:path';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';

const READ_MS = 10_000;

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
    : { url: address, program: join(import.meta.dirname, '..', '..', '..', 'bin', 'secret') };
}

/** What a caller sets for the program: more variables, and the signal that ends it when its time is over. */
type Setting = Pick<ExecFileOptions, 'env' | 'killSignal'>;

/** Runs a program with the name of a secret. It gives what the program printed, or nothing for whatever goes wrong. */
export class Programs extends Context.Service<
  Programs,
  { print(program: string, name: string, setting: Setting): Effect.Effect<string> }
>()('agent-pages/secret/Programs') {}

/** An interruption ends the program with SIGTERM, whatever `killSignal` says: Node does so on an abort. */
export const ofThisMachine = Programs.of({
  print: (program, name, { env, killSignal }) =>
    Effect.callback((resume, signal) => {
      // The agent whose command started the server can lack the folder of Homebrew, where `op` is.
      const PATH = `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin`;
      const options = { env: { ...process.env, PATH, ...env }, killSignal, signal };
      execFile(program, [name], { ...options, timeout: READ_MS }, (err, stdout) =>
        // The error holds what the program printed, so it goes no further.
        resume(Effect.succeed(err ? '' : stdout)),
      );
    }),
});

/**
 * Runs the program once and gives the key, or nothing when there is none. It keeps no key and never tries again, so a
 * caller that forgets its key pays for another run.
 */
export const readSecret = Effect.fnUntraced(function* (
  { program }: Endpoint,
  name: string,
  setting: Setting = {},
) {
  return program ? (yield* (yield* Programs).print(program, name, setting)).trim() : '';
});
