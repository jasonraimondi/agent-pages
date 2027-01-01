import { wrongExcerpts } from '../../excerpt.mts';
import { HttpError, isRecord } from '../../http.mts';
import { lenient } from '../../question.mts';
import { ignoredFields, list, object, parse, warningLines } from '../../schema.mts';
import type { Question, Round, Settled } from './round.mts';
import { afterEvent } from './stages.mts';

type Decided = Omit<Settled, 'veto'>;

/** What an agent sends, ready to stand in a round. */
export type Incoming = { title?: string; questions: Question[]; settled: Settled[] };

/** A round as it is once the questions are in it, and whether it was there before. */
export type Asked = { round: Round; appended: boolean };

function parseSettled(s: unknown, at: string): Decided {
  if (!isRecord(s)) throw new HttpError(400, `${at} is not an object`);
  if (typeof s.id !== 'string' || s.id === '') {
    throw new HttpError(400, `${at}.id must be a non-empty string`);
  }
  if (typeof s.decision !== 'string' || s.decision === '') {
    throw new HttpError(400, `${at}.decision must be a non-empty string`);
  }
  return {
    id: s.id,
    decision: s.decision,
    reason: typeof s.reason === 'string' ? s.reason : '',
  };
}

function firstDuplicate(ids: string[]): string | undefined {
  return ids.find((id, i) => ids.indexOf(id) !== i);
}

function parseRound(input: unknown) {
  if (!isRecord(input)) throw new HttpError(400, 'a round must be an object');
  const questions = parse(object({ questions: list(lenient) }), input).questions;
  const { settled: decided = [] } = input;
  if (!Array.isArray(decided)) throw new HttpError(400, 'settled must be an array');
  const settled = decided.map((s, i) => parseSettled(s, `settled[${i}]`));
  if (questions.length === 0 && settled.length === 0) {
    throw new HttpError(400, 'a round needs "questions" or "settled" entries');
  }
  const dupe = firstDuplicate([...questions.map((q) => q.id), ...settled.map((s) => s.id)]);
  if (dupe) throw new HttpError(400, `id "${dupe}" appears twice`);
  return {
    title: typeof input.title === 'string' ? input.title : undefined,
    questions,
    settled,
  };
}

/** What a round that can be read says without effect. */
export function roundWarnings(input: unknown): string[] {
  const read = parseRound(input);
  return warningLines(
    input,
    ignoredFields(input, read),
    wrongExcerpts(read.questions, ['questions']),
  );
}

export function incomingFrom(input: unknown): Incoming {
  const { title, questions, settled } = parseRound(input);
  return {
    title,
    questions: questions.map((asked) => ({
      panel: [],
      ...asked,
      draft: { selected: [], notes: '', unclear: false, attachments: [] },
    })),
    settled: settled.map((decided) => ({ ...decided, veto: { vetoed: false, reason: '' } })),
  };
}

/** Puts the questions in the latest round if that takes any, else in the next one. */
export function withAsked(latest: Round | null, { title, questions, settled }: Incoming): Asked {
  if (latest && afterEvent(latest.status, 'ask')) {
    const ids = new Set([...latest.questions, ...latest.settled].map(({ id }) => id));
    const taken = [...questions, ...settled].find(({ id }) => ids.has(id));
    if (taken) throw new HttpError(400, `id "${taken.id}" is already in round ${latest.n}`);
    const round = {
      ...latest,
      settled: [...latest.settled, ...settled],
      questions: [...latest.questions, ...questions],
    };
    return { round, appended: true };
  }
  if (questions.length === 0) {
    throw new HttpError(
      400,
      'settled decisions alone can only join an open round; a new round needs a question',
    );
  }
  const n = (latest?.n ?? 0) + 1;
  const round: Round = {
    n,
    title: title ?? `Round ${n}`,
    status: 'open',
    notes: '',
    delivered: false,
    settled,
    questions,
  };
  return { round, appended: false };
}
