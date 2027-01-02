// Reads Slack for the inbox with `src/slack/`, through the connector of Claude or with the user's own app.
import * as Effect from 'effect/Effect';
import { readWithApp, SLACK_MS } from '../src/slack/app-reader.ts';
import { Fault } from '../src/slack/fault.ts';
import { KeyFault } from '../src/slack/problem.ts';
import { readSlack, type Result } from '../src/slack/reader.ts';
import { ofThisMachine } from '../src/slack/slack.ts';
import type { SlackApp } from './api.ts';
import type { Look } from './look.ts';

export { Fault, type FaultKind } from '../src/slack/fault.ts';
export { KeyFault, type Problem } from '../src/slack/problem.ts';
export type { Result } from '../src/slack/reader.ts';
export type { Look } from './look.ts';

const LOOK_MS = 90_000;

/** Looks at Slack once. `known` is the user id that an earlier look proved. It throws only a `Fault`, because any other error can quote what the process printed. */
export async function look(signal: AbortSignal, limitMs = LOOK_MS, known: string | null = null): Promise<Result> {
  try {
    return await Effect.runPromiseWith(ofThisMachine)(readSlack(limitMs, known), { signal });
  } catch (err) {
    throw err instanceof Fault ? err : new Fault({ kind: signal.aborted ? 'stopped' : 'ended' });
  }
}

/** Looks at Slack once with the app, for the user with the id `me`. Throws only a `Fault` or a `KeyFault`, for the same reason. */
export async function lookWithApp(app: SlackApp, me: string, signal: AbortSignal, slackMs = SLACK_MS): Promise<Look> {
  try {
    return await Effect.runPromiseWith(ofThisMachine)(readWithApp(app, me, slackMs), { signal });
  } catch (err) {
    throw err instanceof Fault || err instanceof KeyFault ? err : new Fault({ kind: signal.aborted ? 'stopped' : 'ended' });
  }
}
