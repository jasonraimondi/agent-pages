import { checkNotes } from '../../pulls/news.ts';
import * as Effect from 'effect/Effect';
import { openPage } from '../../../client.ts';
import { readEntries } from '../../../ea/conversation.ts';
import { nextOfHandover, placeOf } from '../../../ea/handover.ts';
import { entryLog, submissionLog } from '../../../ea/log.ts';
import { nextLines } from '../../../ea/next.ts';
import { noteSaid } from '../../../ea/parallel.ts';
import {
  allSubmissions,
  deskFacts,
  deskPath,
  knownTenantOf,
  listDesks,
  newestDesk,
  tenantOfDesk,
} from '../../../ea/server.ts';
import { noteStarsSaid } from '../../../ea/stars.ts';
import { defaultPlace, type Place } from '../../../linear.ts';
import { hasNotebook, readTickets } from '../../../local-tickets.ts';
import { pageUrls, readServerInfo } from '../../../store.ts';
import { tenantKey, tenantName, tenantOf } from '../../../tenant.ts';
import { liveWaiters } from '../../../waiter.ts';
import { tasksOnlyRead } from '../../helpers/builders.ts';
import { helperNotes } from '../../helpers/runs.ts';
import { failThrown, fromPromise, printTaken } from '../../run.ts';
import { attempt } from '../../waiting/command.ts';
import { positional, UsageError } from '../arguments.ts';
import type { Command } from '../cli.ts';
import { caller, deskDir } from './desk.ts';

function currentTenantDesk(): string {
  const tenant = tenantOf(process.cwd());
  const dir = newestDesk(tenantKey(tenant));
  if (!dir) {
    throw new Error(
      `no desk registered for ${tenantName(tenant)} (${tenant}); pass <dir> or push a brief first`,
    );
  }
  return dir;
}

/** Where the settings put a new ticket of the repository, and the numbers of its open tickets on this Mac, which it can have with each setting. */
function ticketFacts(dir: string): { ticketPlace?: Place; tickets: string[] } {
  const tenant = knownTenantOf(dir);
  if (!tenant) return { tickets: [] };
  const ticketPlace = defaultPlace(tenantKey(tenant));
  if (ticketPlace !== 'local' && !hasNotebook()) return { ticketPlace, tickets: [] };
  try {
    return {
      ticketPlace,
      tickets: readTickets(tenantKey(tenant)).open.map(({ number }) => number),
    };
  } catch (err) {
    console.error(`warning: ${(err as Error).message}`);
    return { ticketPlace, tickets: [] };
  }
}

export const next: Command = (args) => {
  if (args.length > 1) throw new UsageError('expected 0 or 1 argument(s)');
  return printTaken(() => {
    const dir = args.length === 1 ? deskDir(args[0]) : currentTenantDesk();
    const me = caller();
    const facts = deskFacts(dir);
    const handover = nextOfHandover(dir, me);
    // The request to hand over forbids new helpers, so only the next EA hears of the switch and the stars.
    if (placeOf(dir, me) === 'asked') Object.assign(facts, { parallel: false, starred: [] });
    if (facts.parallel && !handover.alone) noteSaid(dir);
    if (!handover.alone) noteStarsSaid(dir, facts.starred);
    Object.assign(facts, ticketFacts(dir), {
      helpers: helperNotes(dir),
      onlyRead: tasksOnlyRead(dir),
    });
    const lines = nextLines(facts, liveWaiters(dir), handover);
    if (!handover.alone && placeOf(dir, me) === 'free') {
      lines.push(...checkNotes(dir, knownTenantOf(dir)));
    }
    return lines.join('\n');
  });
};

export const tickets: Command = (args) => {
  if (args.length > 1) throw new UsageError('expected 0 or 1 argument(s)');
  return attempt(() => {
    const tenant = args.length ? tenantOfDesk(deskDir(args[0])) : tenantOf(process.cwd());
    if (!tenant) throw new Error('this desk belongs to no repository, so it has no tickets');
    const { open, damaged, conflicts } = readTickets(tenantKey(tenant));
    for (const { number, state, title, file } of open) {
      console.log([number, state, JSON.stringify(title), file].join('\t'));
    }
    for (const { name, why } of damaged) {
      console.error(`warning: cannot read the ticket ${name}: ${why}`);
    }
    for (const { name, number } of conflicts) {
      console.error(
        `warning: ${name} is a second version of ${number}, which a sync set aside. It is no ticket: show the user both`,
      );
    }
    return 0;
  });
};

export const log: Command = (args) => {
  const [dirArg] = positional(args, 1);
  return attempt(() => {
    const dir = deskDir(dirArg);
    const sections = [
      ...allSubmissions(dir).map((s) => ({
        at: s.submission.submittedAt,
        text: submissionLog(s),
      })),
      ...readEntries(dir).entries.map((e) => ({ at: e.at, text: entryLog(e) })),
    ];
    sections.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    console.log(sections.map(({ text }) => text).join('\n'));
    return 0;
  });
};

export const list: Command = (args) => {
  const onlyOpen = args[0] === '--open';
  positional(args, onlyOpen ? 1 : 0);
  return Effect.gen(function* () {
    const info = readServerInfo();
    const root = info && (yield* fromPromise(() => pageUrls(info, '')))[0];
    for (const desk of listDesks(tenantKey(tenantOf(process.cwd())))) {
      if (desk.damage !== undefined) {
        console.error(`warning: cannot read the latest brief in ${desk.dir}: ${desk.damage}`);
        continue;
      }
      const { dir, title, n, waiting } = desk;
      if (onlyOpen && waiting === 0) continue;
      const state = waiting ? `${waiting} waiting on the user` : 'nothing waits on the user';
      const where = root ? `${root + deskPath(dir)}\t${dir}` : dir;
      console.log(`${title}\tbrief ${n}, ${state}\t${where}`);
    }
    return 0;
  }).pipe(failThrown);
};

export const open: Command = (args) => {
  const [dirArg] = positional(args, 1);
  return Effect.suspend(() => openPage(deskPath(deskDir(dirArg)))).pipe(Effect.as(0), failThrown);
};
