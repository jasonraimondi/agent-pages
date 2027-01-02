import { damageOf, handoverOf } from '../../ea/handover.ts';
import { type Launcher, lastTerminal } from '../../ea/launch.ts';
import { eaOf, sessionLog } from '../../ea/memory.ts';
import type { Tabs } from '../../server.ts';
import { matchesWaiter, processStart } from '../../waiter.ts';
import { stageOf } from '../handover/stages.ts';
import { type Log, readLogs } from './logs.ts';
import { noteTold, quietLines, recordQuiet, untold, words, wroteAt } from './news.ts';
import { ASK_MS, stallsOf } from './stalls.ts';

/** Two turns that lie further apart than this had a sleep of the Mac between them. */
const SLEPT_MS = 2 * 60_000;

export type WatchedDesk = {
  id: string;
  dir: string;
  tenant: string;
  title: string;
  /** The address of the brief below the token, and the card that a notification leads to. */
  path: string;
  card: string;
  /** The tasks in work that wait on nobody. */
  tasks: string[];
};

type Ports = {
  tabs: Pick<Tabs, 'anyOpen' | 'notify' | 'send'>;
  launcher: Pick<Launcher, 'look' | 'isBlocked'>;
};

/** Whether nobody may act on a desk, or nobody can tell who has it. */
function isBetweenEas(dir: string): boolean {
  if (damageOf(dir)) return true;
  const { hand, end } = handoverOf(dir) ?? {};
  return stageOf(hand ?? null, end) === 'offered';
}

/** The logs of the EA of a desk, null when its process is gone, or undefined when they cannot be told. */
async function logsOf(dir: string, now: number): Promise<Log[] | null | undefined> {
  const ea = eaOf(dir);
  if (ea?.pid === undefined) return null;
  const runs = matchesWaiter(ea.pid, ea.at);
  if (!runs) return runs === false ? null : undefined;
  const main = sessionLog(ea.pid);
  const startedAt = processStart(ea.pid);
  // Another EA can work on the desk before its first wait.
  if (!main || startedAt === null || lastTerminal(dir) !== ea.terminal) return undefined;
  return readLogs(main, { startedAt, movedSince: now - ASK_MS });
}

const NOT_OPEN = new Set(['none', 'failed', 'refused']);

/** Notices when the work on a desk goes quiet, and tells the EA and then the user. It starts and ends nothing. */
export class Watch {
  #ports: Ports;
  #lastTurn = 0;
  #isBusy = false;
  /** Since when each desk is watched without a break. */
  #from = new Map<string, number>();
  /** When each desk was last seen with its EA. */
  #seenAt = new Map<string, number>();

  constructor(ports: Ports) {
    this.#ports = ports;
  }

  async turn(desks: WatchedDesk[], now = Date.now()): Promise<void> {
    if (this.#isBusy) return;
    this.#isBusy = true;
    const slept = now < this.#lastTurn || now - this.#lastTurn >= SLEPT_MS;
    this.#lastTurn = now;
    const before = slept ? new Map<string, number>() : this.#from;
    this.#from = new Map();
    try {
      for (const desk of desks) {
        try {
          if (isBetweenEas(desk.dir)) {
            recordQuiet(desk.dir, [], now);
            continue;
          }
          const from = before.get(desk.id) ?? now;
          this.#from.set(desk.id, from);
          await this.#look(desk, from, now);
        } catch {
          console.error(`ea: ${desk.id}: cannot tell whether work is quiet`);
        }
      }
    } finally {
      this.#isBusy = false;
    }
  }

  async #look(desk: WatchedDesk, from: number, now: number): Promise<void> {
    const { id, dir, tenant, tasks } = desk;
    const { tabs } = this.#ports;
    const shown = quietLines(dir, tenant, now).join('\n');
    const logs = await logsOf(dir, now);
    if (logs !== null) this.#seenAt.set(id, now);
    const seenAt = logs === null ? (this.#seenAt.get(id) ?? 0) : 0;
    const { due, keys } =
      logs === undefined
        ? { due: [], keys: new Set<string>() }
        : stallsOf({ now, from, wroteAt: wroteAt(dir), seenAt, logs, tasks });
    const isNormal = due.length > 0 && (await this.#isNormal(id, dir, logs === null));
    // An EA that leaves no log is seen only here, and the silence after it counts from then.
    if (isNormal && logs === null) this.#seenAt.set(id, now);
    const open = recordQuiet(dir, isNormal ? [] : due, now);
    const late = untold(dir, open, now);
    if (late.length && (await tabs.anyOpen())) {
      for (const q of late) {
        tabs.notify({
          id: `quiet:${id}:${q.key}`,
          title: `${desk.title}: work is quiet`,
          body: words(q, now),
          tag: `quiet:${id}`,
          path: desk.path,
          parts: [desk.card],
        });
      }
      noteTold(dir, late, keys, now);
    }
    if (quietLines(dir, tenant, now).join('\n') !== shown) tabs.send(id, { kind: 'ea' });
  }

  /** Whether the silence has a reason that the page shows already: a prompt that waits on the user, or an EA that cannot be seen. */
  async #isNormal(id: string, dir: string, isGone: boolean): Promise<boolean> {
    const { launcher } = this.#ports;
    if (isGone) return !NOT_OPEN.has((await launcher.look(id)).state);
    const terminal = eaOf(dir)?.terminal;
    return terminal !== undefined && (await launcher.isBlocked(terminal));
  }
}
