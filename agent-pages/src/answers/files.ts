import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { sends } from '../../answer.mjs';
import type { Brief } from '../../ea/brief.ts';
import type { SentMessage } from '../../ea/conversation.ts';
import { takeBack } from '../../ea/later.ts';
import { HttpError, isRecord } from '../../http.ts';
import { DamagedFile, readSaved } from '../../store.ts';
import { createFile, onDisk, replaceFile, sweepDrafts } from '../files.ts';
import { ofThisMachine } from '../waiting/processes.ts';
import {
  type Body,
  requireAllShown,
  requireFits,
  type Saved,
  typedLate,
  withDraft,
  withLateText,
  withNote,
} from './changes.ts';
import { afterCutOff, afterSubmit, answerable, type Desk, submissionOf } from './desk.ts';
import { isStored, type Stored } from './submission.ts';

/** The numbers of the files `1.json`, `2.json`, … in a folder, in order. */
export function numbered(folder: string): number[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((f) => /^\d+\.json$/.test(f))
    .map((f) => Number.parseInt(f, 10))
    .sort((a, b) => a - b);
}

const loggedDamage = new Set<string>();

/** What `read` makes of the files of a desk, or null when one is damaged, because every page asks about all desks. */
export function unlessDamaged<T>(dir: string, read: () => T): T | null {
  try {
    return read();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const key = `${dir}:${message}`;
    if (!loggedDamage.has(key)) {
      loggedDamage.add(key);
      console.error(`ea: ignoring damaged desk ${dir}: ${message}`);
    }
    return null;
  }
}

export function readBrief(dir: string, n: number): Brief {
  const brief = JSON.parse(readFileSync(join(dir, 'briefs', `${n}.json`), 'utf8')) as Brief;
  if (!isRecord(brief) || !Array.isArray(brief.workstreams))
    throw new Error(`brief ${n} is damaged`);
  // Briefs from older versions have no tasks.
  for (const ws of brief.workstreams) ws.tasks ??= [];
  return brief;
}

export function currentBrief(dir: string): { n: number; brief: Brief } | null {
  const n = numbered(join(dir, 'briefs')).at(-1);
  return n === undefined ? null : { n, brief: readBrief(dir, n) };
}

/** Refuses a request made on a brief that a newer one has replaced. */
export function briefFor(dir: string, body: Body): Brief {
  const current = currentBrief(dir);
  if (!current || current.n !== body.brief) throw new HttpError(409, 'a new brief has arrived');
  return current.brief;
}

const pathOf = (dir: string, n: number, kind: string) => join(dir, 'submissions', `${n}.${kind}`);
export const submissionPath = (dir: string, n: number) => pathOf(dir, n, 'json');
export const isClaimed = (dir: string, n: number) => existsSync(pathOf(dir, n, 'delivered'));
export const isHandled = (dir: string, n: number) => existsSync(pathOf(dir, n, 'handled'));

/** Without the folder there is no past answer, and the page must still show the brief. */
export function submissionsOf(dir: string): number[] {
  try {
    return numbered(join(dir, 'submissions'));
  } catch {
    return [];
  }
}

export const nextNumber = (dir: string) => (numbered(join(dir, 'submissions')).at(-1) ?? 0) + 1;

export function readSubmission(dir: string, n: number): Stored {
  const stored: unknown = JSON.parse(readFileSync(submissionPath(dir, n), 'utf8'));
  if (!isStored(stored)) throw new Error(`submission ${n} is damaged`);
  return stored;
}

/** A submission, or null when it cannot be read, which the log names once. */
export const wholeSubmission = (dir: string, n: number) =>
  unlessDamaged(dir, () => {
    try {
      return readSubmission(dir, n);
    } catch (err) {
      throw new DamagedFile(submissionPath(dir, n), (err as Error).message);
    }
  });

/** The messages of the user, in order. One that cannot be read is left out, and the count of past answers names it. */
export const messagesIn = (dir: string): SentMessage[] =>
  submissionsOf(dir).flatMap((n) => {
    try {
      const { key, submission } = readSubmission(dir, n);
      const { submittedAt: at, message } = submission;
      if (!message) return [];
      const marker = pathOf(dir, n, 'delivered');
      const claimed = statSync(marker, { throwIfNoEntry: false });
      // An older `wait` leaves the file empty.
      const deliveredAt = claimed
        ? readFileSync(marker, 'utf8').trim() || claimed.mtime.toISOString()
        : null;
      return [{ n, at, key, message, deliveredAt, handled: isHandled(dir, n) }];
    } catch {
      return [];
    }
  });

/** Whether the claim of a submission says when it was made. One from before the handled marks is empty. */
export const hasTimeOfClaim = (dir: string, n: number) =>
  statSync(pathOf(dir, n, 'delivered')).size > 0;

/** The submissions that no `wait` has claimed, and the claimed ones that are not handled. */
export function notHandled(dir: string): { unread: number[]; unhandled: number[] } {
  const all = numbered(join(dir, 'submissions'));
  const claimed = all.filter((n) => isClaimed(dir, n));
  return {
    unread: all.filter((n) => !claimed.includes(n)),
    // A claim without a time says nothing about the work, so only the newest is asked about.
    unhandled: claimed.filter(
      (n) => !isHandled(dir, n) && (n === claimed.at(-1) || hasTimeOfClaim(dir, n)),
    ),
  };
}

/** The oldest submission that no `wait` has printed. One that cannot be read holds back no other, and `next` names it. */
export function unclaimed(dir: string): ({ n: number } & Stored) | null {
  for (const n of numbered(join(dir, 'submissions'))) {
    const stored = !isClaimed(dir, n) && wholeSubmission(dir, n);
    if (stored) return { n, ...stored };
  }
  return null;
}

const RECENT_SUBMISSIONS = 20;

/** The keys of the last Submits, which tell a page that did not get the reply that its own arrived. */
export const submitKeys = (dir: string): string[] =>
  submissionsOf(dir)
    .slice(-RECENT_SUBMISSIONS)
    .flatMap((n) => {
      try {
        const { key, submission } = readSubmission(dir, n);
        return key && !submission.message ? [key] : [];
      } catch {
        return [];
      }
    });

/**
 * Submit writes the submission first and the desk second. A server that stopped in between left the sent answers on the
 * desk as drafts, which the next Submit would send again. Takes them off.
 */
function takeOffSent(dir: string, desk: Desk): Desk {
  const { submitted } = desk;
  const all = submissionsOf(dir);
  // Nothing proves that an older server was cut off, and a guess could take away what he typed again.
  if (submitted === undefined) return { ...desk, submitted: all.at(-1) ?? 0 };
  for (const n of all.filter((n) => n > submitted).reverse()) {
    const stored = wholeSubmission(dir, n);
    if (!stored || stored.submission.message) continue;
    return afterCutOff(desk, readBrief(dir, stored.brief), n, stored.submission);
  }
  return desk;
}

export function readDesk(dir: string): Desk {
  const saved: Partial<Desk> | null = readSaved(join(dir, 'desk.json'), isRecord);
  // Desks from older versions have no undone messages.
  const desk: Desk = { notes: '', drafts: {}, sent: {}, undone: {}, ...saved };
  return unlessDamaged(dir, () => takeOffSent(dir, desk)) ?? desk;
}

/** What a save of an answer makes of the desk. `at` is where the links of a refusal start. */
export function draftSaved(dir: string, body: Body, at: string): Saved {
  const { key, brief: n } = body;
  const current = currentBrief(dir);
  const isKnown = () => numbered(join(dir, 'briefs')).some((known) => known === n);
  const typed =
    typeof key === 'string' && current && isKnown()
      ? typedLate(current.brief, readBrief(dir, Number(n)), key, body)
      : undefined;
  const late = typed && withLateText(readDesk(dir), typed, body);
  if (late) return late;
  if (body.dropped !== undefined)
    throw new HttpError(409, 'this text answers no item of the brief');
  const asked = typeof key === 'string' ? answerable(briefFor(dir, body)).get(key) : undefined;
  const item = requireFits(asked, body);
  return withDraft(readDesk(dir), String(key), item, body, at);
}

export function noteSaved(dir: string, body: Body, at: string): Saved {
  if (typeof body.notes !== 'string') throw new HttpError(400, '"notes" must be a string');
  return withNote(readDesk(dir), body, at);
}

/** Runs what reads the desk and can refuse. */
const attempt = <A>(run: () => A) => Effect.try({ try: run, catch: (err) => err as Error });

const textOf = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const makeFolderOf = (path: string) => onDisk(() => mkdirSync(dirname(path), { recursive: true }));

/** Every change of `desk.json` comes here, each save while the user types too, so this alone says how safe and slow one is. */
export const writeDesk = (dir: string, desk: Desk) => {
  const path = join(dir, 'desk.json');
  return Effect.andThen(makeFolderOf(path), replaceFile(path, textOf(desk)));
};

/** Removes the drafts that killed processes left of the answers of a desk, which hold what the user typed. */
export const sweepAnswers = (dir: string) =>
  Effect.andThen(
    sweepDrafts(dir, /^desk\.json$/, (pid) => ofThisMachine.isAlive(pid)),
    sweepDrafts(join(dir, 'submissions'), /^\d+\.(json|delivered|handled|.+\.taken)$/, (pid) =>
      ofThisMachine.isAlive(pid),
    ),
  );

/** Gives false when another server stored a submission of that number first. */
export const storeSubmission = (dir: string, n: number, stored: Stored) => {
  const path = submissionPath(dir, n);
  return Effect.andThen(makeFolderOf(path), createFile(path, textOf(stored)));
};

const now = Effect.map(Clock.currentTimeMillis, (ms) => new Date(ms).toISOString());

/** Stores what the user answered as a submission. A page that did not get the reply sends the same `key` again. */
export const submit = Effect.fnUntraced(function* (
  dir: string,
  body: Body,
  key: string | undefined,
) {
  for (;;) {
    const at = yield* now;
    const ready = yield* attempt(() => {
      // Before anything is read, so that what another server stores after that read takes this number.
      const n = nextNumber(dir);
      if (key && submitKeys(dir).includes(key)) return null;
      const brief = briefFor(dir, body);
      const desk = readDesk(dir);
      requireAllShown(brief, desk, body);
      const submission = submissionOf(brief, desk, at);
      if (submission.workstreams.length === 0 && submission.notes.trim() === '') {
        throw new HttpError(400, 'nothing to submit');
      }
      const items = [...answerable(brief)].filter(
        ([key, item]) => desk.drafts[key] && sends(item, desk.drafts[key]),
      );
      // Before the submission is there: a `wait` that claims it at once must not hear that an answer in it is put off.
      // A note alone does no action, so that one stays put off.
      const answered = items.filter(
        ([key, { kind }]) => kind !== 'action' || desk.drafts[key].picked.length,
      );
      takeBack(
        dir,
        answered.map(([key]) => key),
      );
      const keys = items.map(([key]) => key);
      return {
        n,
        stored: { brief: Number(body.brief), ...(key && { key }), submission },
        left: afterSubmit(desk, brief, { n, at, keys, hasNote: true }),
      };
    });
    if (!ready) return undefined;
    if (yield* storeSubmission(dir, ready.n, ready.stored)) {
      yield* writeDesk(dir, ready.left);
      return ready.stored.submission;
    }
  }
});

/** Creating the marker lets only one `wait` win. Older versions left it empty, and `notHandled` tells their claims by that. */
const claim = (dir: string, n: number) =>
  Effect.flatMap(now, (at) => createFile(pathOf(dir, n, 'delivered'), `${at}\n`));

/** Takes the oldest submission no `wait` has printed. */
export const claimSubmission = Effect.fnUntraced(function* (dir: string) {
  for (;;) {
    const found = yield* attempt(() => unclaimed(dir));
    if (!found) return null;
    const { n, brief, submission } = found;
    if (yield* claim(dir, n)) return { n, brief, ...submission };
  }
});

/** Marks submission `n` handled, auto-claiming it if no `wait` has claimed it yet. */
export const markHandled = (dir: string, n: number) =>
  Effect.andThen(claim(dir, n), replaceFile(pathOf(dir, n, 'handled'), ''));
