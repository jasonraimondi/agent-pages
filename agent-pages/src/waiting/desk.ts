import * as Cause from 'effect/Cause';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import { claimClosedTickets, hasClosedTicketNews } from '../../ea/closed-tickets.ts';
import {
  type Caller,
  claimHandover,
  claimInPlace,
  claimOutcome,
  placeOf,
  refusalFor,
  takeDesk,
  takenOf,
} from '../../ea/handover.ts';
import { claimClose, recordPane } from '../../ea/launch.ts';
import { recordEa, terminalId } from '../../ea/memory.ts';
import { claimParallel, hasParallelNews } from '../../ea/parallel.ts';
import {
  claimSubmission,
  deskFacts,
  hasUnclaimed,
  knownTenantOf,
  putOffIn,
  ticketsInWork,
} from '../../ea/server.ts';
import { claimStars, hasStarNews } from '../../ea/stars.ts';
import { detectPane } from '../../hosts.ts';
import { claimChecks, hasChecks } from '../pulls/news.ts';
import { claimQuiet, hasQuiet } from '../quiet/news.ts';
import { attempt, type News, tell, untilNews } from './command.ts';
import { ofThisMachine, Processes } from './processes.ts';
import { ownRecord } from './record.ts';
import { requireTerminal } from './terminal.ts';
import { liveOn, whileWaiting } from './waiting.ts';

/** How long the EA that lost the desk gets to print that and leave, before its `wait` is stopped. */
const LEAVE_MS = 5_000;
const LOOK_AGAIN_MS = 100;

/** Whether the `wait` of the EA that handed the desk over still runs, after it had the time to end. */
const isOldWaitLeft = Effect.fnUntraced(function* (dir: string) {
  const taken = (yield* attempt(() => takenOf(dir))).at(-1);
  if (!taken) return false;
  const deadline = (yield* Clock.currentTimeMillis) + LEAVE_MS;
  for (;;) {
    const isLeft = (yield* liveOn(dir)).some(
      ({ agentPane, startedAt }) => agentPane?.id === taken.from.terminal && startedAt <= taken.at,
    );
    if (!isLeft) return false;
    if ((yield* Clock.currentTimeMillis) >= deadline) return true;
    yield* Effect.sleep(LOOK_AGAIN_MS);
  }
});

const newsOf = (found: object | null): News | null =>
  found && { text: JSON.stringify(found, null, 2), code: 0 };

function claimAnswers(dir: string) {
  const found = claimSubmission(dir);
  if (!found) return null;
  try {
    const putOff = putOffIn(dir);
    return { ...found, ...(putOff.length && { putOff }) };
  } catch {
    // The submission is claimed now, so it has to be printed.
    return found;
  }
}

/** The news that the user makes on the page of a desk. */
function newsFromPage(dir: string, me: Caller) {
  const starredNow = () => {
    try {
      return deskFacts(dir).starred;
    } catch {
      // A brief that cannot be read must not end the wait.
      return [];
    }
  };
  const inWork = () => ticketsInWork(dir);
  return {
    isThere: () =>
      hasUnclaimed(dir) ||
      hasParallelNews(dir, me) ||
      hasStarNews(dir, me, starredNow) ||
      hasClosedTicketNews(dir, me, knownTenantOf(dir), inWork) ||
      hasChecks(dir, knownTenantOf(dir), me) ||
      hasQuiet(dir, knownTenantOf(dir), me),
    claim: () =>
      claimAnswers(dir) ??
      claimParallel(dir, me) ??
      claimStars(dir, me, starredNow) ??
      claimClosedTickets(dir, me, knownTenantOf(dir), inWork) ??
      claimChecks(dir, knownTenantOf(dir), me) ??
      claimQuiet(dir, knownTenantOf(dir), me),
  };
}

/** `ea-page wait`: prints the next thing that the EA of a desk has to hear. */
export const waitOnDesk = Effect.fnUntraced(
  function* (dir: string, me: Caller, { replace, seconds }: { replace: boolean; seconds: number }) {
    yield* attempt(() => takeDesk(dir, me, terminalId()));
    const ended = yield* tell(() => newsOf(claimOutcome(dir, me)));
    if (ended !== null) return ended;
    yield* attempt(() => {
      const refusal = refusalFor(dir, me);
      if (refusal && placeOf(dir, me) !== 'watching') throw new Error(refusal);
    });

    /** To watch for the outcome of a handover is no act on the desk. */
    const isActing = () => !refusalFor(dir, me);
    const notePane = () => recordPane(dir, detectPane(process.env));
    const fromPage = newsFromPage(dir, me);
    const look = Effect.gen(function* () {
      const isNews = yield* attempt(() => isActing() && fromPage.isThere());
      if (isNews) yield* requireTerminal;
      // Herdr can take seconds, in which the desk can go to another EA, so the place on it is checked after that.
      return yield* tell(() =>
        newsOf(
          claimInPlace(
            dir,
            me,
            () => (isNews ? fromPage.claim() : null) ?? claimHandover(dir, me) ?? claimClose(dir),
          ),
        ),
      );
    });
    const wait = Effect.gen(function* () {
      yield* attempt(() => {
        if (!isActing()) return;
        notePane();
        recordEa(dir);
      });
      // It can have waited for days, and its agent goes on from here, unless a signal ended it.
      return yield* Effect.onExit(
        untilNews(seconds, () => 'nothing submitted yet', look),
        (exit) =>
          Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)
            ? Effect.void
            : attempt(() => {
                if (isActing()) notePane();
              }),
      );
    });
    const isLeft = yield* isOldWaitLeft(dir);
    const own = ownRecord(process.env, new Date());
    return yield* whileWaiting(dir, { replace: isLeft || replace, target: 'desk' }, own, wait);
  },
  Effect.provideService(Processes, ofThisMachine),
);
