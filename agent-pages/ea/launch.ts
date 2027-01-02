// Starts one EA in Herdr for a desk that has none, and ends an EA that it started after a quiet day.
import * as Effect from 'effect/Effect';
import { which } from '../hosts.ts';
import * as driver from '../src/handover/driver.ts';
import { type HandoverNews, newsOf } from '../src/handover/news.ts';
import type { Caller } from '../src/handover/place.ts';
import { type Exec, Herdr, herdrBy, runProgram } from '../src/herdr/herdr.ts';
import { askIfQuiet, close } from '../src/launching/closing.ts';
import { Desks, type Options as DeskOptions } from '../src/launching/desks.ts';
import { seenPanes } from '../src/launching/panes.ts';
import { look, start } from '../src/launching/starting.ts';
import type { EaState } from '../src/launching/state.ts';
import type { Memory } from './memory.ts';

export type { HandoverNews } from '../src/handover/news.ts';
export type { Exec } from '../src/herdr/herdr.ts';
export { claimClose } from '../src/launching/closing.ts';
export type { LaunchDesk } from '../src/launching/desks.ts';
export { isTrusted, unfit } from '../src/launching/fitness.ts';
export { recordPane } from '../src/launching/panes.ts';
export { closesOld, setClosesOld } from '../src/launching/record.ts';
export type { EaState } from '../src/launching/state.ts';

export const execHerdr: Exec = (bin, args) => Effect.runPromise(runProgram(bin, args, { timeoutMs: 10_000, killSignal: 'SIGKILL' }));

/** The terminal from which an agent last worked on a desk. */
export const lastTerminal = (dir: string): string | undefined => Effect.runSync(seenPanes({ dir }))[0]?.pane.id;

/** Remembers that the EA that has a desk since a handover wrote on it: the one that took it, or one that has also waited there. */
export const recordFirstWrite = (dir: string, terminal: string | undefined, caller: Caller): void =>
  Effect.runSync(driver.recordFirstWrite(dir, terminal, caller));

const DEFAULTS = { quietMs: 24 * 60 * 60_000, freshMs: 2_000, killMs: 15_000, fullTokens: 250_000, settleMs: 10_000 };

type Options = Omit<DeskOptions, keyof typeof DEFAULTS> & Partial<typeof DEFAULTS> & {
  exec?: Exec;
  find?: (name: string) => string | undefined;
};

export class Launcher {
  #herdr: Herdr['Service'];
  #desks: Desks['Service'];
  #queue = new Map<string, Promise<unknown>>();

  constructor({ exec = execHerdr, find = which, ...options }: Options) {
    this.#herdr = herdrBy(exec, find);
    this.#desks = { ...DEFAULTS, ...options, findClaude: () => find('claude'), starting: new Set(), looks: new Map() };
  }

  #with<A, E>(effect: Effect.Effect<A, E, Herdr | Desks>): Effect.Effect<A, E> {
    return effect.pipe(Effect.provideService(Herdr, this.#herdr), Effect.provideService(Desks, this.#desks));
  }

  /** Runs one thing at a time for each desk. */
  #inTurn<A, E>(id: string, effect: Effect.Effect<A, E, Herdr | Desks>): Promise<A> {
    const mine = (this.#queue.get(id) ?? Promise.resolve()).then(() => Effect.runPromise(this.#with(effect)));
    const settled = mine.catch(() => {});
    this.#queue.set(id, settled);
    void settled.then(() => { if (this.#queue.get(id) === settled) this.#queue.delete(id); });
    return mine;
  }

  async #onEachDesk(tend: (id: string) => Effect.Effect<void, Error, Herdr | Desks>): Promise<void> {
    for (const id of this.#desks.ids()) {
      await this.#inTurn(id, tend(id)).catch((err) => console.error(`ea: ${id}: ${(err as Error).message}`));
    }
  }

  /** Whether an EA is open for a desk, and what to tell the user of it. */
  look(id: string): Promise<EaState> {
    return Effect.runPromise(this.#with(look(id)));
  }

  /** Whether Herdr says that the agent in a terminal waits on a prompt. */
  async isBlocked(terminal: string): Promise<boolean> {
    const found = await Effect.runPromise(this.#herdr.terminal(terminal));
    return found?.status === 'blocked';
  }

  /** Starts an EA for a desk unless one is open, or can be. */
  start(id: string): Promise<EaState> {
    return this.#inTurn(id, start(id));
  }

  /** Asks each EA that the server started, and whose desk was quiet for long enough, to end. */
  askQuietOnes(): Promise<void> {
    return this.#onEachDesk(askIfQuiet);
  }

  /** Ends the terminal of an EA that says it is done. It throws, and the terminal stays, when anything speaks against it. */
  close(id: string, terminal: unknown): Promise<void> {
    return this.#inTurn(id, close(id, terminal));
  }

  /** Takes the offer of an EA that was asked to hand its desk over. It throws, and the EA keeps the desk, when anything speaks against it. */
  offer(id: string, offered: Record<string, unknown>): Promise<void> {
    return this.#inTurn(id, driver.offer(id, offered));
  }

  /** Asks each full EA to hand its desk over, and moves each handover on. */
  tendHandovers(): Promise<void> {
    return this.#onEachDesk(driver.tend);
  }

  /** Ends the old EA of handover `h` for the user. It throws, and the terminal stays, when anything speaks against it. */
  closeOld(id: string, h: number): Promise<void> {
    return this.#inTurn(id, driver.closeOld(id, h));
  }

  /** What to tell the user of a handover, given the memory of his EA. */
  news(id: string, memory: Memory | null | undefined): HandoverNews | undefined {
    return Effect.runSync(this.#with(newsOf(id, memory)));
  }
}
