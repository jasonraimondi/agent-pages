import * as Effect from 'effect/Effect';
import { NOT_FOUND, parseAnswer, runProgram } from '../herdr/herdr.mts';
import { TerminalGone } from './errors.mts';

/**
 * Fails when Herdr says that the terminal of this process has ended, because nobody would read what a wait takes then.
 * While Herdr does not answer, the wait goes on. A signal has to get through in that time, or a wait that was replaced takes the answer.
 */
export const requireTerminal = Effect.gen(function* () {
  const terminal = process.env.HC_TERMINAL_ID;
  if (!terminal) return;
  const { code, stdout } = yield* runProgram('hc', ['get', terminal, '--json'], {
    timeoutMs: 3_000,
    killSignal: 'SIGKILL',
  });
  if (code === NOT_FOUND || (code === 0 && parseAnswer(stdout)?.state === 'finished')) {
    return yield* new TerminalGone({ terminal });
  }
});
