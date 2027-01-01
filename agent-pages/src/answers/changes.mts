import { draftText, isEditOf, isSameItem, mayReplace, sends, wordsAsked } from '../../answer.mjs';
import type { Attachment, AttachmentView } from '../../attach.mts';
import { approvalOf, type Brief, MAX_EDIT_LENGTH } from '../../ea/brief.mts';
import { HttpError, isRecord } from '../../http.mts';
import { hasHidden } from '../../message.mjs';
import { offers, readTicket } from '../../new-ticket.mjs';
import { isLate, type Saves, withSave } from '../../saves.mts';
import {
  type Answer,
  answerable,
  type Asked,
  attachmentsFor,
  decided,
  type Desk,
  type Edit,
  keptText,
  normalizeConcernPicked,
  withFiles,
} from './desk.mts';
import { isStringList } from './submission.mts';

export type Body = Record<string, unknown>;

/** What the reply to a save says besides `ok`. `kept` is the id of the text that it left on the desk without its item. */
export type SaveReply = { late?: true; kept?: string };
/** What a save makes of the desk, which stays as it is when there is none. */
export type Saved = SaveReply & { desk?: Desk };

export const attachmentView = (a: Attachment, at: string): AttachmentView => ({
  ...a,
  href: `${at}file?${new URLSearchParams({ path: a.path })}`,
});

/** An answer as the page gets it, with links that start at `at`. */
export function answerView<T extends Answer>(answer: T, at: string, kind?: Asked['kind']) {
  const { attachments = [], ...rest } = answer;
  const files = withFiles(attachments.map((a) => attachmentView(a, at)));
  return { ...rest, picked: normalizeConcernPicked(kind, rest.picked), ...files };
}

/** Whether a save sets a field. A page that shares its fields names the `changed` ones, and an older page sets all. */
const sets = ({ changed }: Body, field: string) =>
  !Array.isArray(changed) || changed.includes(field);

/** Whether a save would replace a value that its page has not shown. */
const isUnseen = ({ base, ...body }: Body, saved: object) =>
  isRecord(base) &&
  Object.entries(saved).some(([field, value]) => {
    const known = base[field];
    return sets(body, field) && Array.isArray(known) && !mayReplace(known, value);
  });

const newerAnswer = (details: object) =>
  new HttpError(409, 'another page has saved a newer answer', { conflict: true, ...details });

function parseEdit(value: unknown, { kind, item }: Asked): Edit | undefined {
  if (value === null) return undefined;
  const draft = kind === 'question' ? item.draft : undefined;
  if (
    (kind !== 'action' && !draft) ||
    !isRecord(value) ||
    typeof value.text !== 'string' ||
    typeof value.newer !== 'boolean'
  ) {
    throw new HttpError(
      400,
      '"edit" must be null, or the "text" of an action\'s message or of a draft, and whether there is a "newer" one',
    );
  }
  const { text, newer } = value;
  if (text.length > MAX_EDIT_LENGTH) {
    const most = MAX_EDIT_LENGTH.toLocaleString('en');
    throw new HttpError(400, `the message is over ${most} characters`);
  }
  if (draft && !text.isWellFormed()) throw new HttpError(400, 'the text has a broken character');
  if (draft && 'title' in draft && !readTicket(text)) {
    throw new HttpError(400, 'the text is no new ticket');
  }
  return isEditOf(item, text) ? { text, newer } : undefined;
}

function parseUnclear(value: unknown, { kind }: Asked): true | undefined {
  if (typeof value !== 'boolean' || (value && kind !== 'question')) {
    throw new HttpError(400, '"unclear" must be a boolean, and only a question can be unclear');
  }
  return value || undefined;
}

/** What a save sets on an item of `brief` that a push has dropped since, or nothing for any other save. */
export function typedLate(current: Brief, brief: Brief, key: string, body: Body) {
  const item = answerable(brief).get(key);
  if (!item) return undefined;
  const isDropped = !isSameItem(answerable(current).get(key), item);
  if (!isDropped && typeof body.dropped !== 'string') return undefined;
  const typed = {
    ...(sets(body, 'notes') && typeof body.notes === 'string' && { notes: body.notes }),
    ...(sets(body, 'edit') &&
      body.edit !== undefined && { edit: parseEdit(body.edit, item)?.text ?? null }),
  };
  return Object.keys(typed).length ? { brief, key, item, isDropped, typed } : undefined;
}

/**
 * Keeps the text of a save for an item that a push has dropped since. It takes the place of a kept text only when the
 * page knew that one. A page that saw the drop marks its save with a name of its own in `dropped`, because another
 * question can have the key by now. Returns nothing for any other save.
 */
export function withLateText(
  desk: Desk,
  { brief, key, item, isDropped, typed }: NonNullable<ReturnType<typeof typedLate>>,
  body: Body,
): Saved | undefined {
  const { base, dropped } = body;
  const kept = desk.kept ?? [];
  const { title, text } = wordsAsked(item.kind, item.item);
  const known = kept.findLast(
    (k) =>
      k.key === key &&
      k.title === title &&
      k.text === text &&
      Object.entries(typed).every(([field, value]) => {
        const replaces = isRecord(base) ? base[field] : undefined;
        const seen = [value, ...(Array.isArray(replaces) ? replaces : [])];
        return mayReplace(seen, field === 'notes' ? k.notes : (k.message ?? null));
      }),
  );
  // The answer to the item that has the key now can have a higher number.
  const field = typeof dropped === 'string' ? `${key} ${dropped}` : key;
  if (isLate(desk.saves, field, body)) return { late: true, ...(known && { kept: known.id }) };
  const left = {
    notes: typed.notes ?? known?.notes ?? '',
    message: (typed.edit === undefined ? known?.message : typed.edit) ?? undefined,
  };
  const next = keptText(desk, brief, key, left, known?.attachments);
  if (!known && next.length === 0) return undefined;
  const ofField: { saves?: Saves } = withSave(desk.saves, field, body);
  const saves = isDropped ? withSave(ofField.saves, key, body) : ofField;
  return {
    desk: { ...desk, kept: [...kept.filter((k) => k !== known), ...next], ...saves },
    late: true,
    ...(next[0] && { kept: next[0].id }),
  };
}

/** The item that a save is for, once its pick and note fit it. */
export function requireFits(item: Asked | undefined, body: Body): Asked {
  const { key, picked, notes } = body;
  if (!item) throw new HttpError(404, `no item ${String(key)}`);
  if (
    (sets(body, 'picked') || picked !== undefined) &&
    (!Array.isArray(picked) ||
      !picked.every((p) => item.choices.includes(p)) ||
      (!item.many && picked.length > 1))
  ) {
    throw new HttpError(400, '"picked" must list choices of the item');
  }
  if ((sets(body, 'notes') || notes !== undefined) && typeof notes !== 'string') {
    throw new HttpError(400, '"notes" must be a string');
  }
  return item;
}

/** Saves what the user entered for an item. `at` is where the links of the answer start that a refusal shows. */
export function withDraft(desk: Desk, key: string, item: Asked, body: Body, at: string): Saved {
  if (isLate(desk.saves, key, body)) return { late: true };
  const drafts = { ...desk.drafts };
  const allSent = { ...desk.sent };
  const undone = { ...desk.undone };
  const [draft, sent] = [drafts[key], allSent[key]];
  const saved: Answer | undefined = draft ?? sent;
  const filesFor = (notes: string) =>
    item.kind === 'decision' ? [] : attachmentsFor(desk, key, notes, saved?.attachments);
  const now = {
    picked: normalizeConcernPicked(item.kind, saved?.picked ?? []),
    notes: saved?.notes ?? '',
    edit: saved?.edit?.text ?? null,
    unclear: Boolean(saved?.unclear),
  };
  if (isUnseen(body, now)) {
    const files = withFiles(filesFor(now.notes).map((a) => attachmentView(a, at)));
    throw newerAnswer({
      current: { ...now, edit: saved?.edit ?? null, ...files },
      draft: draft ? answerView(draft, at, item.kind) : null,
      sent: sent ? answerView(sent, at, item.kind) : null,
    });
  }
  const picked = sets(body, 'picked') ? (body.picked as string[]) : now.picked;
  const notes = sets(body, 'notes') ? (body.notes as string) : now.notes;
  // A page that has not touched the edit or the mark, or is older than them, sends none.
  const isSet = (field: string) => sets(body, field) && body[field] !== undefined;
  const edit = isSet('edit') ? parseEdit(body.edit, item) : saved?.edit;
  const unclear = isSet('unclear') ? parseUnclear(body.unclear, item) : saved?.unclear;
  // An approval that he clears after he sent it ends, and the blank draft is what says so.
  let takesBack = item.kind === 'question' && item.item.draft !== undefined && sent !== undefined;
  // The agent still holds a cleared pick or note, but the page must not offer an undone text to copy again.
  if (sets(body, 'edit') && body.edit === null && sent?.edit && sent.at === body.reopened) {
    const { edit: gone, ...rest } = sent;
    undone[key] = gone.text;
    if (rest.picked.length || rest.notes.trim()) allSent[key] = rest;
    else {
      delete allSent[key];
      takesBack = false;
    }
  }
  const isBlank = picked.length === 0 && notes.trim() === '' && !edit && !unclear;
  if (isBlank && !takesBack) delete drafts[key];
  else {
    const marks = { ...(edit && { edit }), ...(unclear && { unclear }) };
    drafts[key] = { picked, notes, ...marks, ...withFiles(filesFor(notes)) };
  }
  const saves = withSave(desk.saves, key, body);
  return { desk: { ...desk, drafts, sent: allSent, undone, ...saves } };
}

/** Saves the note of the whole brief. */
export function withNote(desk: Desk, body: Body, at: string): Saved {
  const { notes } = body;
  if (isLate(desk.saves, '', body)) return { late: true };
  if (isUnseen(body, { notes: desk.notes })) {
    const files = attachmentsFor(desk, '', desk.notes).map((a) => attachmentView(a, at));
    throw newerAnswer({ current: { notes: desk.notes, ...withFiles(files) } });
  }
  return { desk: { ...desk, notes: notes as string, ...withSave(desk.saves, '', body) } };
}

/** Counts an uploaded file. `slot` is the key of its item, '' for the whole brief, or null for a message, which the page sends with its files. */
export function withUpload(desk: Desk, slot: string | null, attachment: Attachment): Desk {
  const { uploads, nextAttachment = 1 } = desk;
  const all =
    slot === null ? uploads : { ...uploads, [slot]: [...(uploads?.[slot] ?? []), attachment] };
  return { ...desk, nextAttachment: nextAttachment + 1, ...(all && { uploads: all }) };
}

/** Refuses a submit from a page that shows another message than it would send. An older page sends no `edits`. */
function requireShown(brief: Brief, desk: Desk, edits: unknown): void {
  if (!isRecord(edits)) return;
  for (const ws of brief.workstreams) {
    for (const { id } of ws.actions) {
      const key = `${ws.id}/${id}`;
      if ((desk.drafts[key] ?? desk.sent[key])?.edit?.text !== edits[key]) {
        throw changedOn(`a message in ${ws.name}`);
      }
    }
  }
}

const changedOn = (what: string) =>
  new HttpError(409, `${what} changed on another page. Check it, then submit again.`);

/** Refuses a submit from a page that does not show each comment that it approves. A page from before drafts shows none and sends no `approves`. */
function requireShownDrafts(brief: Brief, desk: Desk, approves: unknown): void {
  const refuse = (why: string) => new HttpError(409, why);
  for (const ws of brief.workstreams) {
    for (const question of ws.questions) {
      const key = `${ws.id}/${question.id}`;
      const draft = desk.drafts[key];
      const approval = draft && approvalOf(question, decided(draft), draft.edit?.text);
      if (!approval) continue;
      const name = 'title' in approval ? 'the new ticket' : `the comment for ${approval.ticket}`;
      if (!isRecord(approves) || approves[key] !== draftText(approval)) {
        throw refuse(
          `${name} is not the one that this page shows. Check it, then submit again. If it goes on, reload the page.`,
        );
      }
      if (hasHidden(draftText(approval))) {
        throw refuse(
          `${name} has characters that do not show. Press “Remove them” below it, then submit again.`,
        );
      }
      if (!('title' in approval)) continue;
      if (!approval.title) {
        throw refuse('the new ticket has no title. Write one, then submit again.');
      }
      if (question.draft && 'teams' in question.draft && !offers(question.draft, approval)) {
        throw refuse(
          'the new ticket has a team, a state or a person that your EA no longer offers. Pick another one, then submit again.',
        );
      }
    }
  }
}

function isShownAs(draft: Answer | null, kind: Asked['kind'], seen: unknown): boolean {
  if (draft === null) return seen === null;
  if (!isRecord(seen) || !isStringList(seen.picked)) return false;
  const picked = normalizeConcernPicked(kind, draft.picked);
  return (
    picked.length === seen.picked.length &&
    picked.every((p, i) => p === (seen.picked as string[])[i]) &&
    draft.notes === seen.notes &&
    (draft.edit?.text ?? null) === seen.edit &&
    Boolean(draft.unclear) === seen.unclear
  );
}

/** Refuses a submit whose `seen` snapshot disagrees with what the server would send. Older pages send no `seen`. */
function requireSeen(brief: Brief, desk: Desk, seen: unknown): void {
  if (!isRecord(seen)) return;
  const { notes, drafts } = seen;
  if (typeof notes === 'string' && notes !== desk.notes) throw changedOn('the submission note');
  if (!isRecord(drafts)) return;
  for (const [key, item] of answerable(brief)) {
    const draft = desk.drafts[key];
    if (!isShownAs(draft && sends(item, draft) ? draft : null, item.kind, drafts[key] ?? null)) {
      const { name } = brief.workstreams.find((ws) => key.startsWith(`${ws.id}/`))!;
      throw changedOn(`an answer in ${name}`);
    }
  }
}

/** Refuses a submit that would send something else than its page shows. */
export function requireAllShown(brief: Brief, desk: Desk, body: Body): void {
  requireShown(brief, desk, body.edits);
  requireShownDrafts(brief, desk, body.approves);
  requireSeen(brief, desk, body.seen);
}
