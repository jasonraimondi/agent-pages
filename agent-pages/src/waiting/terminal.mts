import { execFile } from 'node:child_process';
import * as Effect from 'effect/Effect';
import { TerminalGone } from './errors.mts';

const HERDR_TIMEOUT_MS = 3_000;
/** The exit code with which `hc` says that it knows no such terminal. */
export const NOT_FOUND = 3;

type Answer = { status: unknown; stdout: string };

const askHerdr = (terminal: string) =>
  Effect.callback<Answer>((resume) => {
    const child = execFile(
      'hc',
      ['get', terminal, '--json'],
      { timeout: HERDR_TIMEOUT_MS, killSignal: 'SIGKILL' },
      (err, stdout) => resume(Effect.succeed({ status: err ? err.code : 0, stdout })),
    );
    return Effect.sync(() => {
      child.kill('SIGKILL');
    });
  });

/**
 * Fails when Herdr says that the terminal of this process has ended, because nobody would read what a wait takes then.
 * While Herdr does not answer, the wait goes on. A signal has to get through in that time, or a wait that was replaced takes the answer.
 */
export const requireTerminal = Effect.gen(function* () {
  const terminal = process.env.HC_TERMINAL_ID;
  if (!terminal) return;
  const { status, stdout } = yield* askHerdr(terminal);
  if (status === NOT_FOUND || (status === 0 && isFinished(stdout))) {
    return yield* new TerminalGone({ terminal });
  }
});

function isFinished(answer: string): boolean {
  try {
    return JSON.parse(answer)?.state === 'finished';
  } catch {
    return false;
  }
}
