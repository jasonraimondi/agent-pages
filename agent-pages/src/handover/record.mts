import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as Effect from 'effect/Effect';
import { eaOf } from '../../ea/memory.mts';
import { HttpError, isRecord } from '../../http.mts';
import { createFile, onDisk, replaceFile } from '../files.mts';

/** An agent on a desk: its process, a time at which that ran, and its terminal. */
export type Holder = { pid: number; at: string; terminal: string };

/** `handover.json`, which only the server writes. */
export type Handover = {
  h: number;
  from: Holder;
  /** Whether the page started the EA that hands over. */
  own: boolean;
  tokens: number;
  askedAt: string;
  note?: string;
  offeredAt?: string;
  launchedAt?: string;
  /** The terminal of the fresh EA, once Herdr told it. */
  to?: string;
};

export type Outcome = {
  h: number;
  outcome: 'taken' | 'called off';
  at: string;
  from: Holder;
  own: boolean;
  /** Whether the EA had offered the desk, or was only asked to. */
  offered: boolean;
  /** The EA that took the desk. */
  to?: Holder;
  why?: string;
  /** The old EA is gone and the fresh one did not get the desk, so the page starts another EA. */
  lost?: true;
};

/** What an agent says of the way in which a handover ends. */
export type Ending = Pick<Outcome, 'outcome' | 'to' | 'why' | 'lost'>;

/** The agent that waited last on a desk. */
export type Ea = { at: string; terminal?: string; pid?: number } | null;

/** What the files say of the handovers of a desk. */
export type Desk = {
  dir: string;
  hand: Handover | null;
  /** How each handover ended, the first one first. */
  ends: Outcome[];
  ea: Ea;
};

/** A file of a handover that is there and does not say what it should, so nobody can tell who has the desk. */
export class Damaged extends HttpError {
  readonly _tag = 'Damaged';
  readonly path: string;
  constructor(path: string) {
    super(409, `the file ${path} cannot be read, so it is not known who has this desk`);
    this.path = path;
  }
}

/** The handover that a file holds, or undefined when that is none. */
const parseHandover = (saved: unknown): Handover | undefined =>
  isRecord(saved) && Number.isInteger(saved.h) && isRecord(saved.from)
    ? (saved as Handover)
    : undefined;

function parseOutcome(saved: unknown): Outcome | undefined {
  const end = parseHandover(saved) as Outcome | undefined;
  const isWhole =
    end?.outcome === 'called off' || (end?.outcome === 'taken' && Number.isInteger(end.to?.pid));
  return isWhole ? end : undefined;
}

const handoverPath = (dir: string) => join(dir, 'handover.json');
const OUTCOME = /^handover\.(\d+)\.outcome$/;

/** What `parse` finds in a file, or null when there is no file. */
const read = <A,>(path: string, parse: (saved: unknown) => A | undefined) =>
  Effect.suspend((): Effect.Effect<A | null, Damaged> => {
    try {
      const found = parse(JSON.parse(readFileSync(path, 'utf8')));
      if (found !== undefined) return Effect.succeed(found);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return Effect.succeed(null);
    }
    return Effect.fail(new Damaged(path));
  });

export const readHandover = (dir: string) => read(handoverPath(dir), parseHandover);

const readOutcome = Effect.fnUntraced(function* (path: string) {
  return (yield* read(path, parseOutcome)) ?? (yield* Effect.fail(new Damaged(path)));
});

export const endOf = (h: number | undefined, ends: Outcome[]) => ends.find((end) => end.h === h);

/** How each handover of a desk ended, the first one first. */
export const outcomesOf = Effect.fnUntraced(function* (dir: string) {
  const names = readdirSync(dir).filter((name) => OUTCOME.test(name));
  const ends = yield* Effect.forEach(names, (name) => readOutcome(join(dir, name)));
  return ends.sort((a, b) => a.h - b.h);
});

/** The handovers in which the desk went to a fresh EA. */
export const takenOf = (dir: string) =>
  Effect.map(outcomesOf(dir), (ends) => ends.filter(({ outcome }) => outcome === 'taken'));

/** The newest handover of a desk, and how it ended if it did. */
export const newestOf = Effect.fnUntraced(function* (dir: string) {
  const hand = yield* readHandover(dir);
  return hand && { hand, end: endOf(hand.h, yield* outcomesOf(dir)) };
});

/** All that the files say now. The handover is read before the outcomes, because its outcome comes after it. */
export const look = Effect.fnUntraced(function* (dir: string) {
  const hand = yield* readHandover(dir);
  const ends = yield* outcomesOf(dir);
  return { dir, hand, ends, ea: hand && eaOf(dir) } satisfies Desk;
});

export const writeHandover = (dir: string, hand: Handover) =>
  replaceFile(handoverPath(dir), JSON.stringify(hand));

export const updateHandover = Effect.fnUntraced(function* (
  dir: string,
  h: number,
  more: Partial<Handover>,
) {
  const hand = yield* readHandover(dir);
  if (hand?.h === h) yield* writeHandover(dir, { ...hand, ...more });
});

/** Ends a handover, unless it has ended. Gives the outcome that holds, which can be that of another process. */
export const settle = Effect.fnUntraced(function* (
  dir: string,
  { h, from, own, offeredAt }: Handover,
  end: Ending,
) {
  const path = join(dir, `handover.${h}.outcome`);
  const at = new Date().toISOString();
  const mine: Outcome = { h, at, from, own, offered: Boolean(offeredAt), ...end };
  yield* createFile(path, JSON.stringify(mine));
  return yield* readOutcome(path);
});

/**
 * What happened once in a handover: the EA was `told` of the request, or `heard` that it was called off. The EA that has
 * the desk since has `said` something on it. The terminal of the EA that lost the desk has `ended`.
 */
export type Mark = 'told' | 'heard' | 'said' | 'ended';

const markPath = (dir: string, h: number, mark: Mark) => join(dir, `handover.${h}.${mark}`);

export const isMarked = (dir: string, h: number, mark: Mark) => existsSync(markPath(dir, h, mark));

/** Sets a mark. True for the one that set it. */
export const setMark = (dir: string, h: number, mark: Mark) =>
  onDisk(() => {
    try {
      writeFileSync(markPath(dir, h, mark), '', { flag: 'wx' });
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw err;
    }
  });
