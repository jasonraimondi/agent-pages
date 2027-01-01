import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  asksSame,
  editable,
  isEditOf,
  isSameItem,
  sameWords,
  sends,
  wordsAsked,
} from '../../answer.mjs';
import { type Attachment, usedAttachments } from '../../attach.mts';
import {
  approvalOf,
  type Brief,
  type Decision,
  decisionsOf,
  DONE,
  type Item,
  itemsOf,
  settledKey,
} from '../../ea/brief.mts';
import { isEdit } from '../../message.mjs';
import type { Saves } from '../../saves.mts';
import { answersIn, type SentWorkstream, type Submission } from './submission.mts';

/** The user's text for the message of an action or the draft for Linear. `newer` says that the agent changed its own after the edit. */
export type Edit = { text: string; newer: boolean };
/**
 * What the user has entered for one item: the labels they picked, a note, their edit of a message or a comment, whether they
 * asked to explain it, and any attached files. A field that few answers have is left out of the others.
 */
export type Answer = {
  picked: string[];
  notes: string;
  edit?: Edit;
  unclear?: true;
  attachments?: Attachment[];
};
/**
 * What the user typed on an item and had not sent when a push took the item off the brief, with the words of the item.
 * It is no answer: only the page shows it, and nothing sends it or tells an agent what it says. A text that changes
 * gets a new `id`, so nobody dismisses one that he has not seen.
 */
export type Kept = {
  id: string;
  key: string;
  workstream: string;
  title: string;
  text: string;
  notes: string;
  message?: string;
  attachments?: Attachment[];
};
/** What the page keeps between submissions, keyed "workstream/item", or "workstream/settled/decision". */
export type Desk = {
  notes: string;
  drafts: Record<string, Answer>;
  sent: Record<string, Answer & { at: string }>;
  /** The edited messages that the user sent and then undid. The agent still has them. */
  undone: Record<string, string>;
  /** Next attachment marker number on this desk; never decreases or resets. */
  nextAttachment?: number;
  /** Files uploaded to this desk, keyed by item key or "" for the whole-submission note. */
  uploads?: Record<string, Attachment[]>;
  saves?: Saves;
  kept?: Kept[];
  /** The last submission whose answers are off the drafts. Desks from older versions lack it. */
  submitted?: number;
};
export type Asked = Item | Decision;

/** All that the user can answer. */
export const answerable = (brief: Brief): Map<string, Asked> =>
  new Map(
    brief.workstreams.flatMap((ws): [string, Asked][] => [
      ...itemsOf(ws).map((i): [string, Asked] => [`${ws.id}/${i.item.id}`, i]),
      ...decisionsOf(ws).map((d): [string, Asked] => [settledKey(ws, d.item), d]),
    ]),
  );

/** Whether an answer is past: the brief does not show it as sent, because the item went, changed or got a newer answer. */
export const isPast = (desk: Desk, key: string, { submittedAt }: Submission) =>
  desk.sent[key]?.at !== submittedAt;

/** Combines uploaded and previously saved attachments for an item, keeping only those still referenced in `notes`. */
export function attachmentsFor(
  desk: Desk,
  key: string,
  notes: string,
  extra: readonly Attachment[] = [],
): Attachment[] {
  const all = [...(desk.uploads?.[key] ?? []), ...extra];
  return usedAttachments([...new Map(all.map((a) => [a.marker, a])).values()], notes);
}

export const withFiles = (attachments: Attachment[]) => (attachments.length ? { attachments } : {});

const messageOf = (item: Asked | undefined): string | undefined => editable(item?.item);

/** Whether the only change to an action the user did is that its message is now the text they posted. */
function tookOver(sent: Answer, before: Asked | undefined, after: Asked): boolean {
  if (!sent.edit || !sent.picked.length || before?.kind !== 'action') return false;
  const message = messageOf(after);
  return !isEdit(message, sent.edit.text) && sameWords({ ...before.item, message }, after.item);
}

function editAfter(edit: Edit | undefined, before: Asked | undefined, after: Asked) {
  if (!edit || !isEditOf(after.item, edit.text)) return undefined;
  return { text: edit.text, newer: edit.newer || messageOf(before) !== messageOf(after) };
}

/** The text of an item of `brief` as the desk keeps it, or nothing when it is blank. */
export function keptText(
  desk: Desk,
  brief: Brief,
  key: string,
  { notes, message }: { notes: string; message?: string },
  files?: readonly Attachment[],
): Kept[] {
  if (notes.trim() === '' && message === undefined) return [];
  const { kind, item } = answerable(brief).get(key)!;
  return [
    {
      id: randomUUID(),
      key,
      workstream: brief.workstreams.find((ws) => ws.id === key.split('/')[0])!.name,
      ...wordsAsked(kind, item),
      notes,
      ...(message !== undefined && { message }),
      ...withFiles(attachmentsFor(desk, key, notes, files)),
    },
  ];
}

/** What the user typed and did not send on the items that the next brief drops. One that becomes another kind is another item. */
function droppedTexts(desk: Desk, before: Brief, after: Brief): Kept[] {
  const items = answerable(after);
  return [...answerable(before)].flatMap(([key, item]) => {
    const draft = desk.drafts[key];
    if (!draft || isSameItem(items.get(key), item)) return [];
    const sent = desk.sent[key];
    const typed = {
      notes: draft.notes === sent?.notes ? '' : draft.notes,
      message: draft.edit?.text === sent?.edit?.text ? undefined : draft.edit?.text,
    };
    return keptText(desk, before, key, typed, draft.attachments);
  });
}

/**
 * Moves the desk to a new brief. A pick answers the exact words it was made on,
 * and "Explain this" is about them too, so only a note, its attachments, and an edit survive a change to their item.
 */
export function carryOver(desk: Desk, before: Brief, after: Brief): Desk {
  const old = answerable(before);
  const kept = [...(desk.kept ?? []), ...droppedTexts(desk, before, after)];
  const next: Desk = {
    notes: desk.notes,
    drafts: {},
    sent: {},
    undone: {},
    ...(desk.nextAttachment !== undefined && { nextAttachment: desk.nextAttachment }),
    ...(desk.uploads && { uploads: desk.uploads }),
    ...(desk.saves && { saves: desk.saves }),
    ...(desk.submitted !== undefined && { submitted: desk.submitted }),
    ...(kept.length && { kept }),
  };
  for (const [key, item] of answerable(after)) {
    const was = old.get(key);
    if (!isSameItem(was, item)) continue;
    const draft = desk.drafts[key];
    const edit = editAfter(draft?.edit, was, item);
    if (draft && asksSame(was?.item, item.item)) next.drafts[key] = draft;
    else if (draft && (draft.notes || edit)) {
      const files = attachmentsFor(desk, key, draft.notes, draft.attachments);
      next.drafts[key] = {
        picked: [],
        notes: draft.notes,
        ...(edit && { edit }),
        ...withFiles(files),
      };
    }
    const undone = desk.undone[key];
    if (undone !== undefined && messageOf(was) === messageOf(item)) next.undone[key] = undone;
    const sent = desk.sent[key];
    if (sent && sameWords(was?.item, item.item)) next.sent[key] = sent;
    else if (sent && !draft && tookOver(sent, was, item)) {
      const { picked, notes, attachments = [], at } = sent;
      next.sent[key] = { picked, notes, ...withFiles(attachments), at };
    }
  }
  return next;
}

/** An agent could take a pick on a question that the user does not understand for an approval, so it gets none. */
export const decided = ({ picked, unclear }: Answer) => (unclear ? [] : picked);

/** Desks saved before the concern option was renamed may still hold "Do it" on concern items. */
export const normalizeConcernPicked = (kind: Asked['kind'] | undefined, picked: string[]) =>
  kind === 'concern' ? picked.map((p) => (p === 'Do it' ? 'Agree' : p)) : picked;

/** What Submit sends now. */
export function submissionOf(brief: Brief, desk: Desk, submittedAt: string): Submission {
  const workstreams = brief.workstreams.map((ws): SentWorkstream => {
    const sent: SentWorkstream = { id: ws.id, answers: [], concerns: [], actions: [] };
    for (const asked of itemsOf(ws)) {
      const { kind, item } = asked;
      const { id } = item;
      const key = `${ws.id}/${id}`;
      const draft = desk.drafts[key];
      if (!draft || !sends(asked, draft)) continue;
      const { picked, notes, edit, unclear } = draft;
      const files = withFiles(attachmentsFor(desk, key, notes, draft.attachments));
      const message = edit && { message: edit.text };
      switch (kind) {
        case 'question': {
          const selected = decided(draft);
          const approved = approvalOf(item, selected, edit?.text);
          const said = approved ? { approved } : message;
          const { escalated } = item;
          const mark = unclear && { unclear };
          sent.answers.push({
            id,
            escalated,
            selected,
            notes,
            skipped: false,
            ...mark,
            ...said,
            ...files,
          });
          break;
        }
        case 'concern': {
          const response = normalizeConcernPicked(kind, picked)[0] ?? null;
          sent.concerns.push({ id, response, notes, ...files });
          break;
        }
        case 'action':
          sent.actions.push({ id, done: picked.includes(DONE), notes, ...message, ...files });
          break;
        default: {
          const _exhaustive: never = kind;
        }
      }
    }
    const vetoes = decisionsOf(ws).flatMap((d) => {
      const draft = desk.drafts[settledKey(ws, d.item)];
      const { id, decision } = d.item;
      return draft && sends(d, draft) ? [{ id, decision, reason: draft.notes }] : [];
    });
    return { ...sent, ...(vetoes.length && { vetoes }) };
  });
  return {
    submittedAt,
    notes: desk.notes,
    ...withFiles(attachmentsFor(desk, '', desk.notes)),
    workstreams: workstreams.filter((ws) => answersIn(ws).length > 0),
  };
}

/** The desk once submission `n` took the answers `keys` and, with `hasNote`, the note of the whole brief. */
export function afterSubmit(
  desk: Desk,
  brief: Brief,
  { n, at, keys, hasNote }: { n: number; at: string; keys: string[]; hasNote: boolean },
): Desk {
  const items = answerable(brief);
  const drafts = { ...desk.drafts };
  const sent = { ...desk.sent };
  const undone = { ...desk.undone };
  for (const key of keys) {
    const { kind } = items.get(key)!;
    const { attachments, ...draft } = drafts[key];
    const files = kind === 'decision' ? [] : attachmentsFor(desk, key, draft.notes, attachments);
    const picked = normalizeConcernPicked(kind, decided(draft));
    sent[key] = { ...draft, picked, ...withFiles(files), at };
    delete drafts[key];
    delete undone[key];
  }
  const { '': _sent, ...uploads } = desk.uploads ?? {};
  return {
    ...desk,
    drafts,
    sent,
    undone,
    submitted: n,
    ...(hasNote && { notes: '', uploads: Object.keys(uploads).length ? uploads : undefined }),
  };
}

/** The desk without the drafts that submission `n` sent just as they are. What the user has changed since stays a draft. */
export function afterCutOff(desk: Desk, brief: Brief, n: number, submission: Submission): Desk {
  const at = submission.submittedAt;
  const sentNow = new Map(submission.workstreams.flatMap(answersIn));
  // Through JSON, which drops the fields that are undefined, as in the file.
  const wouldSend: Submission = JSON.parse(JSON.stringify(submissionOf(brief, desk, at)));
  const keys = wouldSend.workstreams
    .flatMap(answersIn)
    .filter(([key, answer]) => isDeepStrictEqual(sentNow.get(key), answer))
    .map(([key]) => key);
  const hasNote = submission.notes !== '' && desk.notes === submission.notes;
  return afterSubmit(desk, brief, { n, at, keys, hasNote });
}
