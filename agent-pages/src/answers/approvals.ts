import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as Data from 'effect/Data';
import * as Effect from 'effect/Effect';
import { wordsAsked } from '../../answer.mjs';
import { type Approval, approvalOf } from '../../ea/brief.ts';
import { dirId as deskId } from '../../store.ts';
import { shellQuote } from '../../unread.ts';
import { createFile } from '../files.ts';
import { answerable, isPast } from './desk.ts';
import {
  currentBrief,
  isHandled,
  readBrief,
  readDesk,
  readSubmission,
  submissionPath,
} from './files.ts';

/** Throws unless submission `n` exists on this desk. */
export function requireSubmission(dir: string, n: number): void {
  if (!existsSync(submissionPath(dir, n))) throw new Error(`no submission ${n} in ${dir}`);
}

/** An id in the form that Linear takes (UUID v4). The same approval always gets the same one, so Linear can refuse a second post. */
const commentId = (approval: string) =>
  createHash('sha256')
    .update(approval)
    .digest('hex')
    .replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');

/**
 * What the user approved in submission `n` for the item `key`, or throws. The approval has to stand now: it ends when he
 * opens his answer again or gives another, when the brief no longer asks the same, and when the submission is handled.
 * `madeHere` says why the ticket that the idea has on this Mac allows none in Linear.
 */
export function approvalIn(
  dir: string,
  n: number,
  key: string,
  madeHere: (workstream: string, approvedAt: string) => string | undefined,
): Approval & { id: string; note?: string; submissionNote?: string } {
  requireSubmission(dir, n);
  const { submission } = readSubmission(dir, n);
  const [ws, id] = key.split('/');
  const answer = submission.workstreams.find((w) => w.id === ws)?.answers.find((a) => a.id === id);
  const approved = answer?.approved;
  const isNew = approved !== undefined && 'title' in approved;
  const refuse = (why: string) => new Error(`${why}. ${isNew ? 'Create' : 'Post'} nothing`);
  if (!approved) {
    throw refuse(`submission ${n} does not approve a comment or a new ticket on ${key}`);
  }
  const taken = isNew && (takenBefore(dir, n, key) ?? madeHere(ws, submission.submittedAt));
  if (taken) throw refuse(taken);
  if (isHandled(dir, n)) {
    const left = isNew
      ? 'No create began on it, so ask again'
      : `Whether its comment on ${approved.ticket} was posted is not known here: read the ticket, and ask again if it is not there`;
    throw refuse(`submission ${n} is handled. ${left}`);
  }
  const desk = readDesk(dir);
  if (desk.drafts[key]) {
    throw refuse('the user opened this answer again and has not submitted it');
  }
  if (isPast(desk, key, submission)) {
    throw refuse('a newer brief or a later answer has replaced this approval');
  }
  const { picked, edit } = desk.sent[key];
  const item = answerable(currentBrief(dir)!.brief).get(key);
  const shown = item?.kind === 'question' ? approvalOf(item.item, picked, edit?.text) : undefined;
  if (!isDeepStrictEqual(shown, approved)) {
    throw refuse('the page shows another text as sent than the submission holds');
  }
  return {
    ...approved,
    id: commentId([deskId(dir), submission.submittedAt, n, key].join()),
    ...(answer.notes.trim() && { note: answer.notes }),
    ...(submission.notes.trim() && { submissionNote: submission.notes }),
  };
}

const takenPath = (dir: string, n: number, key: string) =>
  join(dir, 'submissions', `${n}.${key.replace('/', '+')}.taken`);

/** Whether a create began on this approval. */
export const isTaken = (dir: string, n: number, key: string) => existsSync(takenPath(dir, n, key));

// The exact title and the creator, unlike a search, which reads an index that can be behind.
const CREATED =
  'query($title: String!) { viewer { createdIssues(filter: { title: { eq: $title } }, includeArchived: true) { nodes { identifier url createdAt } } } }';

type Create = { m: number; item: string };

/** The approvals of a new ticket for a workstream on which a create began. */
export const createsOf = (dir: string, workstream: string): Create[] =>
  readdirSync(join(dir, 'submissions')).flatMap((name) => {
    const [, m, ws, id] = /^(\d+)\.(.+)\+(.+)\.taken$/.exec(name) ?? [];
    return m && ws === workstream ? [{ m: Number(m), item: `${ws}/${id}` }] : [];
  });

export const mayBeInLinear = (
  dir: string,
  { m, item }: Create,
) => `a create began already on the approval in submission ${m}, so the ticket can be in Linear. This lists the tickets with its exact title that the user created, in all teams:
linear api --variable ${shellQuote(`title=@${takenPath(dir, m, item)}`)} ${shellQuote(CREATED)}`;

/**
 * Why the approval of a new ticket in submission `n` allows no create, when one began before for the same workstream. An
 * earlier one counts until its submission is handled, and also after that while the user is asked in the same words,
 * because only new words tell him that the first try can have made the ticket.
 */
function takenBefore(dir: string, n: number, key: string): string | undefined {
  const asked = (m: number, key: string) => {
    const item = answerable(readBrief(dir, readSubmission(dir, m).brief)).get(key);
    return item && wordsAsked(item.kind, item.item);
  };
  const counts = ({ m, item }: Create) =>
    m === n || (m < n && (!isHandled(dir, m) || isDeepStrictEqual(asked(m, item), asked(n, key))));
  const taken = createsOf(dir, key.split('/')[0]).find(counts);
  return (
    taken &&
    `${mayBeInLinear(dir, taken)}
Only a question in new words, after submission ${taken.m} is handled, allows another create`
  );
}

class AlreadyTaken extends Data.TaggedError('AlreadyTaken') {
  override message = 'another run has just taken this approval. Create nothing';
}

/** Uses up the approval of a new ticket. Linear cannot tell a second create from the first, unlike a comment with an id. */
export const takeApproval = (dir: string, n: number, key: string, title: string) =>
  // `linear api` reads a file as JSON when it parses, so a bare title such as "42" would not arrive as this text.
  Effect.filterOrFail(
    createFile(takenPath(dir, n, key), JSON.stringify(title)),
    (isMine) => isMine,
    () => new AlreadyTaken(),
  );
