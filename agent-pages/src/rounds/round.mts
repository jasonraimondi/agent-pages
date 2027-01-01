import { acceptedBlank, isBlank } from '../../blank.mjs';
import { type Attachment, usedAttachments } from '../../attach.mts';
import { pictureLines } from '../../pictures.mts';
import type { Peer, Question as AskedQuestion } from '../../question.mts';
import type { Saves } from '../../saves.mts';
import { attachmentLines, oneLine, written } from '../../written.mts';
import { afterEvent, type Status } from './stages.mts';

export type Draft = {
  selected: string[];
  notes: string;
  unclear: boolean;
  attachments: Attachment[];
};

export type Question = AskedQuestion & { panel: Peer[]; draft: Draft };

/** A decision made without the user, shown so they can veto it. */
export type Settled = {
  id: string;
  decision: string;
  reason: string;
  veto: { vetoed: boolean; reason: string };
};

export type Round = {
  n: number;
  title: string;
  status: Status;
  notes: string;
  /** Set by `grill-page close`, when the round was answered in chat. */
  closeNote?: string;
  /** False until `wait` prints how the round ended. Rounds from older versions lack it. */
  delivered?: boolean;
  /** Set by Submit. A round submitted without it took the recommendation for each blank question that was not escalated. */
  blanksStayOpen?: true;
  /** Set by Submit, so that a page that did not get the reply can send the same one again. */
  submitKey?: string;
  /** Only while the round is open. */
  saves?: Saves;
  settled: Settled[];
  questions: Question[];
};

export const skipped = (q: Question) => isBlank(q.draft);

/**
 * The ended rounds no `wait` has printed, the oldest first: `submitted`, `aborted` after the last submitted round, or
 * `closed` when it is the newest, because the agent that closed it knows how it ended.
 */
export function claimable(rounds: Round[], isDelivered: (round: Round) => boolean): Round[] {
  const lastSubmitted = rounds.findLast((r) => r.status === 'submitted')?.n ?? 0;
  return rounds.filter(
    (round) =>
      (round.status === 'submitted' ||
        (round.status === 'aborted' && round.n > lastSubmitted) ||
        (round.status === 'closed' && round === rounds.at(-1))) &&
      afterEvent(isDelivered(round) ? 'delivered' : round.status, 'claim'),
  );
}

/** What `wait` prints. An attachment counts only while its marker is still in the notes. */
export function answersOf(round: Round) {
  return {
    round: round.n,
    roundNotes: round.notes,
    vetoes: round.settled
      .filter((s) => s.veto.vetoed)
      .map((s) => ({ id: s.id, decision: s.decision, reason: s.veto.reason })),
    answers: round.questions.map((q) => ({
      id: q.id,
      escalated: q.escalated,
      selected: q.draft.unclear ? [] : q.draft.selected,
      notes: q.draft.notes,
      skipped: skipped(q),
      unclear: q.draft.unclear,
      attachments: usedAttachments(q.draft.attachments, q.draft.notes),
    })),
  };
}

/** What the user entered on the page in a round that ended in chat, if anything. He never pressed Submit. */
export function notSubmittedIn(round: Round) {
  const { roundNotes, vetoes, answers } = answersOf(round);
  const entered = answers.filter((a) => !a.skipped);
  if (!roundNotes.trim() && !vetoes.length && !entered.length) return {};
  return { notSubmitted: { roundNotes, vetoes, answers: entered } };
}

const NOT_SUBMITTED = 'entered on the page, not submitted';

/**
 * What `log` prints for one submitted or closed round. Each bullet that the user did not submit says so, for an agent
 * that copies only that one.
 */
export function roundLog(round: Round): string {
  const isClosed = round.status === 'closed';
  const entered = (label: string) => (isClosed ? `${label} (${NOT_SUBMITTED})` : label);
  const out = [`## Round ${round.n}: ${oneLine(round.title)}`, ''];
  if (isClosed) {
    out.push(
      ...(round.closeNote?.trim()
        ? written('Answered in chat', round.closeNote)
        : ['- Answered in chat']),
      '',
    );
  }
  if (round.notes.trim()) out.push(...written(entered('Note'), round.notes), '');
  for (const q of round.questions) {
    out.push(`### ${oneLine(q.header || q.id)}`, '', q.question, '');
    const accepted = acceptedBlank(round, q);
    const undecided = q.draft.unclear || (skipped(q) && accepted === null);
    const choice = q.draft.unclear
      ? 'unclear, so ask again'
      : skipped(q) && isClosed
        ? 'answered in chat'
        : skipped(q) && accepted === null
          ? 'skipped, still undecided, so ask again'
          : skipped(q)
            ? `skipped, so the recommendation: ${accepted}`
            : q.draft.selected.join(', ') || 'none';
    out.push(
      ...pictureLines(q.context),
      `- ${skipped(q) ? 'Choice' : entered('Choice')}: ${oneLine(choice)}`,
      ...written(entered('Notes'), q.draft.notes),
      ...attachmentLines(
        usedAttachments(q.draft.attachments, q.draft.notes),
        entered('Attachment'),
      ),
    );
    const rejected = q.options
      .filter((o) => !q.draft.selected.includes(o.label))
      .filter((o) => !(skipped(q) && o.recommended))
      .map((o) => (o.recommended ? `${o.label} (recommended)` : o.label));
    if (rejected.length && !undecided && !isClosed) {
      out.push(`- Rejected: ${oneLine(rejected.join(', '))}`);
    }
    out.push('');
  }
  if (round.settled.length) {
    out.push('### Settled', '');
    const vetoed = isClosed ? `vetoed: ${NOT_SUBMITTED}` : 'vetoed';
    const unvetoed = isClosed ? 'not vetoed on the page' : 'kept';
    for (const s of round.settled) {
      const why = s.reason ? ` — ${s.reason}` : '';
      out.push(oneLine(`- ${s.id}: ${s.decision}${why} (${s.veto.vetoed ? vetoed : unvetoed})`));
      if (s.veto.vetoed)
        out.push(...written(entered(oneLine(`Reason for the veto of ${s.id}`)), s.veto.reason));
    }
    out.push('');
  }
  return out.join('\n');
}
