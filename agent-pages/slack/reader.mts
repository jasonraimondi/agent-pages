// Reads Slack for the inbox with `src/slack/`.
import * as Effect from 'effect/Effect';
import { Fault } from '../src/slack/fault.mts';
import { readSlack, type Result } from '../src/slack/reader.mts';
import { ofThisMachine } from '../src/slack/slack.mts';

export { Fault, type FaultKind } from '../src/slack/fault.mts';
export type { Result } from '../src/slack/reader.mts';
export type { Look } from './look.mts';

const LOOK_MS = 90_000;

/** Looks at Slack once. `known` is the user id that an earlier look proved. It throws only a `Fault`, because any other error can quote what the process printed. */
export async function look(signal: AbortSignal, limitMs = LOOK_MS, known: string | null = null): Promise<Result> {
  try {
    return await Effect.runPromiseWith(ofThisMachine)(readSlack(limitMs, known), { signal });
  } catch (err) {
    throw err instanceof Fault ? err : new Fault({ kind: signal.aborted ? 'stopped' : 'ended' });
  }
}
