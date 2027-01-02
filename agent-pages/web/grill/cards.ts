import type { ReactNode } from 'react';
import {
  actualInput,
  confirmInput,
  conflicts,
  enterInput,
  followInput,
  inputCard,
  inputToSave,
  releaseInput,
} from '../../answer.mjs';
import { isBlank } from '../../blank.mjs';
import type { Link } from '../../server.ts';
import { autosave } from '../shared/autosave.ts';
import { failedLine } from '../shared/failures.tsx';
import { uploadingLine, type Upload } from '../shared/uploads.ts';
import { draw } from './draw.tsx';
import { loadSession } from './sessions.ts';
import { isOpen, PAGE, state, submitKey } from './state.ts';
import type { QuestionData, RoundData, SessionData, Settled } from './types.ts';

type QuestionInput = Omit<QuestionData['draft'], 'attachments'>;
type Input = QuestionInput | Settled['veto'] | Pick<RoundData, 'notes'>;
type Fields = Partial<QuestionInput & Settled['veto']>;
type QuestionDetails = {
  attachments: QuestionData['draft']['attachments'];
  attach?: Link;
  context: QuestionData['context'];
  open: boolean;
  isNew: boolean;
  pressed?: string | null;
};

type CardKind = 'question' | 'settled' | 'note';
type CardState<K extends CardKind, I extends Input> = {
  kind: K;
  input: I;
  known: I;
  held: Fields;
  base: Partial<Record<keyof Fields, unknown[]>>;
  confirmedAt: Partial<Record<keyof Fields, number>>;
  draft: ReturnType<typeof autosave>;
  saved: ReactNode;
  uploadError: string;
  uploads: Set<Upload>;
  failed: { name: string }[];
  submitKey: string;
  id?: string;
  field: string;
  busy: (keyof Fields)[];
  unsure?: boolean;
};

type QuestionCard = CardState<'question', QuestionInput> & QuestionDetails;
type SettledCard = CardState<'settled', Settled['veto']>;
type NoteCard = CardState<'note', Pick<RoundData, 'notes'>>;
export type Card = QuestionCard | SettledCard | NoteCard;

// A card is made once, so whatever the user is typing survives updates.
export const cards = new Map<string, Card>();
export const questionKey = (round: RoundData, q: QuestionData) => `${round.n}/q/${q.id}`;
export const settledKey = (round: RoundData, s: Settled) => `${round.n}/s/${s.id}`;
export const noteKey = (round: RoundData) => `${round.n}/r/notes`;
export const questionId = (round: RoundData, q: QuestionData) => `q-${round.n}-${q.id}`;
export const reasonId = (round: RoundData, s: Settled) => `s-${round.n}-${s.id}-reason`;
export const roundNoteId = (round: RoundData) => `round-${round.n}-notes`;

export function questionCard(round: RoundData, q: QuestionData) {
  const card = cards.get(questionKey(round, q));
  if (card?.kind !== 'question') throw new Error('Missing question card');
  return card;
}

export function settledCard(round: RoundData, s: Settled) {
  const card = cards.get(settledKey(round, s));
  if (card?.kind !== 'settled') throw new Error('Missing settled card');
  return card;
}

export function noteCard(round: RoundData) {
  const card = cards.get(noteKey(round));
  return card?.kind === 'note' ? card : undefined;
}

/** An open card shows this browser's input, and a locked one what the server holds, unless some input never reached it. */
export const showsInput = (round: RoundData, card: Card) => isOpen(round) || card.draft.unsaved();

/** What the user has answered, where another page can have changed the field he is in. */
export const answers = (card: QuestionCard) => !isBlank(actualInput(card));

/** While the user is in the text field with the id `field`, the `busy` fields keep what he sees. */
function makeCard<K extends CardKind, I extends Input>({
  kind,
  session,
  round,
  id,
  link,
  input,
  field,
  busy,
  savedText = (text) => text,
}: {
  kind: K;
  session: string;
  round: RoundData;
  id?: string;
  link?: Link;
  input: I;
  field: string;
  busy: (keyof Fields)[];
  savedText?: (text: ReactNode) => ReactNode;
}): CardState<K, I> {
  const draft = autosave({
    retry: true,
    link: () => {
      if (!link) throw new Error('The round is closed.');
      return link;
    },
    body: () => ({ session, round: round.n, id, ...inputToSave(card), page: PAGE }),
    confirmed(sent, reply) {
      confirmInput(card, sent, ++state.clock);
      if (card.unsure || (reply && typeof reply === 'object' && 'late' in reply && reply.late))
        void loadSession();
    },
    blocked: () => conflicts(card).length > 0,
    failed(err) {
      if (err.status === 412) void loadSession();
    },
    show(text) {
      card.saved = savedText(text);
      draw();
    },
  });
  const card: CardState<K, I> = {
    ...inputCard(input),
    input,
    known: { ...input },
    draft,
    kind,
    id,
    field,
    busy,
    saved: '',
    uploadError: '',
    uploads: new Set(),
    failed: [],
    submitKey: submitKey(round, session),
  };
  return card;
}

function makeQuestion(
  session: string,
  round: RoundData,
  q: QuestionData,
  joinsShownRound: boolean,
): QuestionCard {
  const { selected, notes, unclear, attachments } = q.draft;
  // The server reads the file again for each load, and an excerpt must not change while the user answers.
  // A question must not fold by itself when the round closes under the user.
  return Object.assign(
    makeCard({
      kind: 'question',
      session,
      round,
      id: q.id,
      link: round.links.draft,
      input: { selected, notes, unclear },
      field: `${questionId(round, q)}-notes`,
      busy: ['notes'],
    }),
    {
      attachments: [...attachments],
      attach: round.links.attach,
      context: q.context,
      open: isOpen(round),
      isNew: joinsShownRound && isBlank(q.draft),
    },
  );
}

export function changed(card: Card, input: Fields, delay: number, keepUploadError = false) {
  // A file can arrive in a grill that the user has left.
  if (state.refused?.key === card.submitKey) state.refused = null;
  if (!keepUploadError) card.uploadError = '';
  enterInput(card, input);
  if (card.kind === 'question' && card.isNew && !isBlank(card.input)) card.isNew = false;
  card.draft.changed(delay);
  draw();
}

/** Brings a card up to what the server holds in a session asked for at time `asked`. */
function followServer(
  card: Card,
  saved: Input & { attachments?: QuestionData['draft']['attachments'] },
  asked: number,
) {
  const isIn = document.hasFocus() && document.activeElement?.id === card.field;
  const before = JSON.stringify(card.input);
  const hadConflict = conflicts(card).length > 0;
  card.unsure = followInput(card, saved, asked, isIn ? card.busy : []);
  if (JSON.stringify(card.input) !== before) {
    card.saved = '';
    state.isOutdated = true;
  }
  if (hadConflict && conflicts(card).length === 0 && card.draft.pending()) void card.draft.save();
  if (card.kind !== 'question') return;
  if (card.isNew && answers(card)) card.isNew = false;
  if (!saved.attachments) return;
  const known = new Set(saved.attachments.map((a) => a.marker));
  card.attachments = [
    ...saved.attachments,
    ...card.attachments.filter((a) => !known.has(a.marker)),
  ];
}

/** Saves what the user typed in the field he leaves, or shows what another page saved in the meantime. */
export function leave(card: Card) {
  void card.draft.save();
  if (Object.keys(card.held).length === 0) return;
  releaseInput(card);
  card.saved = '';
  draw();
}

export function savedLine(card: Card): ReactNode {
  if (Object.keys(card.held).length)
    return 'Changed on another page. Leave this field to see the change.';
  if (conflicts(card).length) return failedLine('Not saved: another page has a newer answer.');
  return card.uploadError
    ? failedLine(card.uploadError)
    : uploadingLine(card.uploads) || card.saved;
}

/** Makes the cards the session lacks and updates the others. Returns the element id of the first new question. */
export function updateCards(data: SessionData, asked: number) {
  let firstNew = null;
  for (const round of data.rounds) {
    const joinsShownRound = state.shown?.rounds.some((r) => r.n === round.n) ?? false;
    const keep = (key: string, saved: Input, make: () => Card) => {
      const card = cards.get(key);
      if (card) {
        followServer(card, saved, asked);
        return false;
      }
      cards.set(key, make());
      return true;
    };
    for (const s of round.settled) {
      keep(settledKey(round, s), s.veto, () =>
        makeCard({
          kind: 'settled',
          session: data.id,
          round,
          id: s.id,
          link: round.links.veto,
          input: { ...s.veto },
          field: reasonId(round, s),
          busy: ['vetoed', 'reason'],
          savedText: (text) => (text === 'Saved' ? '' : text),
        }),
      );
    }
    for (const q of round.questions) {
      const made = keep(questionKey(round, q), q.draft, () =>
        makeQuestion(data.id, round, q, joinsShownRound),
      );
      if (made) firstNew ??= questionId(round, q);
    }
    if (isOpen(round) || round.notes) {
      keep(noteKey(round), round, () =>
        makeCard({
          kind: 'note',
          session: data.id,
          round,
          link: round.links.note,
          input: { notes: round.notes },
          field: roundNoteId(round),
          busy: ['notes'],
        }),
      );
    }
  }
  // Such a view can miss a change that came after our save, and no news of it will come again.
  if ([...cards.values()].some((card) => card.unsure && !card.draft.unsaved())) void loadSession();
  return firstNew;
}

export const unansweredIn = (round: RoundData) =>
  round.questions.filter((q) => !answers(questionCard(round, q)));
