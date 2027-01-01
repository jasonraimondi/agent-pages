import * as Effect from 'effect/Effect';
import {
  answersOf,
  claimableRounds,
  claimRound,
  latestRound,
  notSubmittedIn,
  type Round,
} from '../../grill/server.mts';
import { shellQuote } from '../../unread.mts';
import { attempt, type News, tell, untilNews } from './command.mts';
import { ofThisMachine, Processes } from './processes.mts';
import { ownRecord } from './record.mts';
import { requireTerminal } from './terminal.mts';
import { whileWaiting } from './waiting.mts';

function newsOf(round: Round | null): News | null {
  if (!round) return null;
  const { n, status, closeNote: note = '' } = round;
  if (status === 'submitted') return { text: JSON.stringify(answersOf(round), null, 2), code: 0 };
  if (status === 'aborted') return { text: JSON.stringify({ round: n, aborted: true }), code: 3 };
  const closed = { round: n, closed: true, note, ...notSubmittedIn(round) };
  return { text: JSON.stringify(closed), code: 4 };
}

function pendingIn(dir: string): string {
  const latest = latestRound(dir);
  if (!latest) return `no round in ${dir}`;
  return latest.status === 'open'
    ? `round ${latest.n} is still open`
    : `round ${latest.n} was already delivered; waiting for a new round`;
}

/** `grill-page wait`: prints how the next round of a grill ended. */
export const waitOnSession = Effect.fnUntraced(
  function* (dir: string, { replace, seconds }: { replace: boolean; seconds: number }) {
    // A round that lacks a field fails here, before the claim, or it would be taken and never printed.
    const hasNews = () => newsOf(claimableRounds(dir)[0] ?? null) !== null;
    const latest = yield* attempt(() => latestRound(dir));
    if (!latest) return yield* Effect.fail(new Error(`no round in ${dir}`));
    const look = Effect.gen(function* () {
      if (!(yield* attempt(hasNews))) return null;
      yield* requireTerminal;
      return yield* tell(() => newsOf(claimRound(dir)));
    });
    const wait = Effect.gen(function* () {
      yield* attempt(() => {
        if (latest.status === 'open' || hasNews()) return;
        console.error(
          `${pendingIn(dir)}. To read its answers again, run grill-page log ${shellQuote(dir)}`,
        );
      });
      return yield* untilNews(seconds, () => pendingIn(dir), look);
    });
    const own = ownRecord(process.env, new Date());
    return yield* whileWaiting(dir, { replace, target: 'session' }, own, wait);
  },
  Effect.provideService(Processes, ofThisMachine),
);
