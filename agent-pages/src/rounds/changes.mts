import { mayReplace } from '../../answer.mjs';
import type { Attachment } from '../../attach.mts';
import { HttpError, isRecord } from '../../http.mts';
import { isLate, withSave } from '../../saves.mts';
import type { Question, Round } from './round.mts';
import { type End, ENDS } from './stages.mts';

type Body = Record<string, unknown>;

/** What a save of the user makes of an open round, or null when the save came too late. */
export type Change = (round: Round, body: Body) => Round | null;

export function questionIn(round: Round, id: unknown): Question {
  const question = round.questions.find((q) => q.id === id);
  if (!question) throw new HttpError(404, `no question ${String(id)}`);
  return question;
}

const replaced = <T extends { id: string }>(all: T[], one: T): T[] =>
  all.map((old) => (old.id === one.id ? one : old));

/** Whether a save sets a field. A page that shares its fields names the `changed` ones, and an older page sets all. */
const sets = ({ changed }: Body, field: string) =>
  !Array.isArray(changed) || changed.includes(field);

/**
 * Refuses a save that would replace an answer its page has not shown. `base` lists for each field the values the page
 * knew. An older page sends none.
 */
function requireSeen({ base, ...body }: Body, saved: object): void {
  if (!isRecord(base)) return;
  const isUnseen = ([field, value]: [string, unknown]) => {
    const known = base[field];
    return sets(body, field) && Array.isArray(known) && !mayReplace(known, value);
  };
  if (Object.entries(saved).some(isUnseen)) {
    throw new HttpError(412, 'another page has saved a newer answer');
  }
}

const onlySet = <T extends object>(body: Body, sent: T) =>
  Object.fromEntries(Object.entries(sent).filter(([field]) => sets(body, field))) as Partial<T>;

/** Makes the change of a save of `field`, whose value is `saved` now. */
function accept(
  round: Round,
  field: string,
  body: Body,
  saved: object,
  change: Partial<Round>,
): Round | null {
  if (isLate(round.saves, field, body)) return null;
  requireSeen(body, saved);
  return { ...round, ...change, ...withSave(round.saves, field, body) };
}

export const withDraft: Change = (round, body) => {
  const question = questionIn(round, body.id);
  const { selected, notes, unclear = question.draft.unclear } = body;
  if (
    !Array.isArray(selected) ||
    !selected.every((s) => question.options.some((o) => o.label === s))
  ) {
    throw new HttpError(400, '"selected" must list option labels');
  }
  if (!question.multiSelect && selected.length > 1) {
    throw new HttpError(400, 'this question takes one option');
  }
  if (typeof notes !== 'string') throw new HttpError(400, '"notes" must be a string');
  if (typeof unclear !== 'boolean') throw new HttpError(400, '"unclear" must be a boolean');
  const draft = { ...question.draft, ...onlySet(body, { selected, notes, unclear }) };
  const questions = replaced(round.questions, { ...question, draft });
  return accept(round, question.id, body, question.draft, { questions });
};

export const withNote: Change = (round, body) => {
  const { notes } = body;
  if (typeof notes !== 'string') throw new HttpError(400, '"notes" must be a string');
  return accept(round, '', body, { notes: round.notes }, { notes });
};

export const withVeto: Change = (round, body) => {
  const settled = round.settled.find((s) => s.id === body.id);
  if (!settled) throw new HttpError(404, `no settled decision ${String(body.id)}`);
  const { vetoed, reason } = body;
  if (typeof vetoed !== 'boolean' || typeof reason !== 'string') {
    throw new HttpError(400, '"vetoed" must be a boolean and "reason" a string');
  }
  const veto = { ...settled.veto, ...onlySet(body, { vetoed, reason }) };
  const all = replaced(round.settled, { ...settled, veto });
  return accept(round, settled.id, body, settled.veto, { settled: all });
};

export function withAttachment(round: Round, question: Question, attachment: Attachment): Round {
  const { draft } = question;
  const attachments = [...draft.attachments, attachment];
  const questions = replaced(round.questions, { ...question, draft: { ...draft, attachments } });
  return { ...round, questions };
}

/** Refuses a Submit from a page that showed another answer than the round holds. An older page sends no `seen`. */
function requireSeenSubmit(round: Round, seen: unknown): void {
  if (!isRecord(seen) || !isRecord(seen.inputs)) return;
  const { notes, inputs } = seen;
  if (![...round.questions, ...round.settled].every(({ id }) => isRecord(inputs[id]))) {
    throw new HttpError(409, 'something was added to the round. Check it, then submit again.');
  }
  const isSeen = (now: object, input: unknown) =>
    isRecord(input) &&
    Object.entries(input).every(([field, value]) =>
      mayReplace([value], (now as Record<string, unknown>)[field]),
    );
  if (
    notes !== round.notes ||
    !round.questions.every((q) => isSeen(q.draft, inputs[q.id])) ||
    !round.settled.every((s) => isSeen(s.veto, inputs[s.id]))
  ) {
    throw new HttpError(409, 'an answer changed on another page. Check it, then submit again.');
  }
}

export function withEnd({ saves: _over, ...round }: Round, end: End, body: Body): Round {
  const ended = { ...round, status: ENDS[end] };
  if (end === 'close' && typeof body.note === 'string') return { ...ended, closeNote: body.note };
  if (end !== 'submit') return ended;
  requireSeenSubmit(round, body.seen);
  const submitKey = typeof body.key === 'string' && { submitKey: body.key };
  return { ...ended, blanksStayOpen: true, ...submitKey };
}
