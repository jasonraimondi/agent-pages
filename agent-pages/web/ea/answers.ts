import {
  answered,
  confirmInput,
  confirmSaved,
  conflicts,
  edited,
  emptyAnswer,
  enter,
  inputCard,
  inputToSave,
  locked,
  merge,
  sameWords,
  toSave,
  unsaved,
  waiting,
} from '../../answer.mjs';
import { autosave } from '../shared/autosave.ts';
import type { SaveReply } from '../../src/answers/changes.ts';
import { clock, PAGE, tick, draw } from './desk.ts';
import { dismissKept } from './kept.ts';
import { isSavingLater } from './presses.ts';
import { view, loaded } from './brief.ts';
import { load } from './loading.ts';
import { markOutdated, clearRefusal } from './submit.ts';
import type { Card, Item, Answer, Note } from './types.ts';

export const GROUPS: {
  kind: Answer['kind'];
  title: string;
  one: string;
  many: string;
  items: (ws: Card) => Item[];
}[] = [
  {
    kind: 'action',
    title: 'Your actions',
    one: 'action',
    many: 'actions',
    items: (ws: Card) => ws.actions,
  },
  {
    kind: 'question',
    title: 'Decisions',
    one: 'decision',
    many: 'decisions',
    items: (ws: Card) => ws.questions,
  },
  {
    kind: 'concern',
    title: 'Concerns',
    one: 'concern',
    many: 'concerns',
    items: (ws: Card) => ws.concerns,
  },
];

// What this browser holds for each item, keyed "workstream/item", and for each decision made without the user, keyed
// "workstream/settled/decision".
export const answers = new Map<string, Answer>();

let made = 0;

export const overall: Note = {
  ...inputCard({ notes: '' }),
  attachments: [],
  saved: '',
  uploadError: '',
  uploads: new Set(),
  failed: [],
  unsure: false,
};

const keyOf = (ws: Card, item: { id: string }) => `${ws.id}/${item.id}`;
const settledKey = (ws: Card, s: { id: string }) => `${ws.id}/settled/${s.id}`;
const settledOf = (ws: Card) => (view!.links.veto ? (ws.settled ?? []) : []);
/** All that the user can answer in a workstream. */
export const entriesOf = (ws: Card) => [
  ...GROUPS.flatMap(({ kind, items }) =>
    items(ws).map((item) => ({ key: keyOf(ws, item), kind, item })),
  ),
  ...settledOf(ws).map((item) => ({ key: settledKey(ws, item), kind: 'decision' as const, item })),
];
export const answersOf = (ws: Card) => entriesOf(ws).map(({ key }) => answers.get(key)!);

function makeAnswer(key: string, kind: Answer['kind']) {
  const initial: Omit<Answer, 'draft'> = {
    ...emptyAnswer(),
    attachments: [],
    key,
    kind,
    saved: '',
    editSaved: '',
    uploadError: '',
    uploads: new Set(),
    failed: [],
    savedTarget: 'notes',
  };
  let sentAtStart: string | undefined;
  let draftAtStart = false;
  const draft = autosave({
    retry: true,
    link: () => view!.links.draft,
    body: () => {
      sentAtStart = answer.sent?.at;
      draftAtStart = answer.hasServerDraft;
      return {
        brief: answer.dropped?.brief ?? view!.n,
        key,
        ...toSave(answer),
        page: PAGE,
        dropped: answer.dropped?.name,
      };
    },
    confirmed(sent, reply) {
      const { late, kept } = reply as SaveReply;
      confirmSaved(answer, sent, tick());
      if (answer.dropped?.isDismissed) return kept && dismissKept(kept);
      if (answer.dropped && !unsaved(answer)) {
        answer.dropped.keptAt = clock;
        answer.draft.cancel();
      }
      if (answer.unsure || late) void load({ resend: false });
    },
    blocked: () => conflicts(answer).length > 0,
    failed(err) {
      if (err.status !== 409) return;
      const beforeSent = sentAtStart;
      const beforeDraft = draftAtStart;
      void load({ resend: false }).then(() => {
        if (
          !locked(answer) &&
          answer.draft.pending() &&
          conflicts(answer).length === 0 &&
          (answer.sent?.at !== beforeSent || answer.hasServerDraft !== beforeDraft)
        ) {
          void answer.draft.save();
        }
      });
    },
    show(text) {
      // The two lines tell of one save, so the other must not keep what it said before.
      const isEdit = answer.editing && answer.savedTarget === 'edit';
      answer.editSaved = isEdit ? text : '';
      answer.saved = isEdit ? '' : text;
      draw();
    },
  });
  const answer: Answer = Object.assign(initial, { draft });
  return answer;
}

/** What Submit sends of an answer, to compare. */
const toSend = (answer: Answer) =>
  !locked(answer) && answered(answer)
    ? JSON.stringify([
        answer.picked,
        answer.notes,
        edited(answer) && answer.edit!.text,
        answer.unclear,
      ])
    : '';

/** Brings the answer of one item up to the view just loaded, which was asked for at time `asked`. */
export function updateAnswer(
  key: string,
  kind: Answer['kind'],
  item: Item,
  asked: number,
  newBrief: boolean,
  busy: string[],
  isIn: boolean,
) {
  const old = answers.get(key);
  const answer = old ?? makeAnswer(key, kind);
  const { item: before, mode } = answer;
  const shownBefore = toSend(answer);
  const hadConflict = conflicts(answer).length > 0;
  Object.assign(
    answer,
    merge(
      answer,
      { item, draft: view!.drafts[key], sent: view!.sent[key], undone: view!.undone?.[key] },
      asked,
      busy,
      isIn && !answer.isSubmitted,
    ),
  );
  answer.later = view!.later.includes(key);
  // It does not move while he is in it, and `putOff` moves one that he has just pressed.
  if (!isIn && !isSavingLater(key)) {
    // A pick that he made in its place, such as an approval, does not go out of sight.
    const hasPickInPlace = old && !answer.isAside && answer.picked.length > 0;
    answer.isAside = answer.later && !hasPickInPlace;
  }
  answers.set(key, answer);
  if (old && !locked(answer) && toSend(answer) !== shownBefore) markOutdated();
  const reworded = old && !sameWords(before, item);
  if (!old || reworded || mode !== answer.mode) {
    // The new number gives the item new elements on the page.
    answer.n = ++made;
    answer.opened = !locked(answer);
    answer.saved = '';
    answer.editSaved = '';
    answer.uploadError = '';
    answer.badge = reworded ? 'Updated' : !old && loaded ? 'New' : null;
    if (locked(answer)) answer.typesReason = false;
  }
  if (locked(answer)) answer.draft.cancel();
  else if (conflicts(answer).length) answer.draft.pause();
  // The server refuses a save made on the brief before this one.
  else if (newBrief && unsaved(answer)) answer.draft.changed(0);
  else if (hadConflict && answer.draft.pending()) void answer.draft.save();
  return newBrief && (!old || Boolean(reworded)) && waiting(answer);
}

export function changed(
  answer: Answer,
  values: Partial<Pick<Answer, 'picked' | 'notes' | 'unclear'> & { edit: Answer['edit'] | string }>,
  delay: number,
  target = 'notes',
  keepUploadError = false,
) {
  answer.savedTarget = target;
  answer.isSubmitted = false;
  answer.changedAt = tick();
  if (target !== 'edit' && !keepUploadError) answer.uploadError = '';
  enter(answer, values);
  // An updated item has lost its pick and its mark, so the badge stays until there is a new one.
  if (answer.badge === 'New' || answer.picked.length > 0 || answer.unclear) answer.badge = null;
  answer.draft.changed(delay);
  clearRefusal();
  draw();
}

export const overallDraft = autosave({
  retry: true,
  link: () => view!.links.note,
  body: () => ({ ...inputToSave(overall), page: PAGE }),
  confirmed(sent, reply) {
    const { late } = reply as SaveReply;
    confirmInput(overall, sent, tick());
    if (overall.unsure || late) void load({ resend: false });
  },
  blocked: () => conflicts(overall).length > 0,
  failed(err) {
    if (err.status === 409) void load({ resend: false });
  },
  show(text) {
    overall.saved = text;
    draw();
  },
});
