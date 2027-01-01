import { edited, emptyAnswer, mayReplace, wordsAsked } from '../../answer.mjs';
import { follow, newKey } from '../shared/requests.ts';
import type { Kept } from '../../src/answers/desk.ts';
import { $, draw } from './desk.ts';
import { view } from './brief.ts';
import { load } from './loading.ts';
import type { BriefView, Dropped, Answer, DroppedAnswer } from './types.ts';

// The answers whose item a push dropped while the server lacked a text of theirs. They go on saving until it has it, each
// under a name of its own, because another question can come with the same key.
export const dropped = new Map<string, DroppedAnswer>();
// Why a kept text is still there after Dismiss, by its id.
export const undismissed = new Map<string, string>();

const NO_TEXT: Record<string, string | null> = { notes: '', edit: null };
export const isCardOf = (
  kept: Pick<Kept, 'key' | 'title' | 'text'>,
  key: string,
  words: Dropped['words'],
) => kept.key === key && kept.title === words.title && kept.text === words.text;

/** Lets go of an answer whose item a push dropped. A text that the server lacks stays, and is saved for the brief that had the item. */
export function drop(answer: Answer, { n, workstreams }: BriefView) {
  const { key, kind, item, base, notes } = answer;
  const typed: Record<string, string> = {
    ...('notes' in base && notes.trim() && { notes }),
    ...('edit' in base && edited(answer) && { edit: answer.edit!.text }),
  };
  answer.draft.cancel();
  const lost = Object.assign(answer, {
    dropped: {
      name: newKey(),
      brief: n,
      typed,
      words: wordsAsked(kind, item),
      workstream: workstreams.find((ws) => ws.id === key.split('/')[0])!.name,
      base: Object.fromEntries(
        Object.keys(typed).map((field) => [field, [...base[field], typed[field], NO_TEXT[field]]]),
      ),
    },
  });
  // Nothing on the new brief can conflict with it any more, and a pick without its question says nothing.
  Object.assign(answer, {
    known: emptyAnswer().known,
    base: { ...lost.dropped.base },
    held: {},
    sent: null,
    hasServerDraft: false,
  });
  const has = (kept: Kept, field: string) =>
    (field === 'edit' ? kept.message : kept.notes) === typed[field];
  if (
    !Object.keys(typed).length ||
    view!.kept?.some(
      (k) =>
        isCardOf(k, key, lost.dropped.words) && Object.keys(typed).every((field) => has(k, field)),
    )
  )
    return;
  dropped.set(lost.dropped.name, lost);
  answer.draft.changed(0);
}

/** The texts to show whose item is off the brief. One that only this tab has stands for the older one that its save replaces. */
export function keptTexts() {
  const kept = view?.kept ?? [];
  const own = [...dropped.values()].map((answer) => {
    const {
      name,
      typed: { edit, ...notes },
      base,
      words,
      workstream,
    } = answer.dropped;
    const older = kept.findLast(
      (k) =>
        isCardOf(k, answer.key, words) &&
        Object.entries(base).every(([field, values]) =>
          mayReplace(values, field === 'edit' ? (k.message ?? null) : k.notes),
        ),
    );
    return {
      name,
      key: answer.key,
      workstream,
      ...words,
      notes: '',
      ...older,
      ...notes,
      ...(edit !== undefined && { message: edit }),
      attachments: answer.attachments,
      answer,
    };
  });
  return [...own, ...kept.filter(({ id }) => !own.some((card) => card.id === id))];
}

/** Dismisses a text on the desk, and shows why it is still there when that fails. */
export async function dismissKept(id: string) {
  undismissed.delete(id);
  await follow(view!.links.dismiss, { id }).catch((err) =>
    undismissed.set(id, `Not dismissed: ${err.message}`),
  );
  await load({ resend: false });
}

export async function dismissText(answer: DroppedAnswer | undefined, id?: string) {
  if (answer) {
    // A save that is on its way still lands.
    answer.dropped.isDismissed = true;
    answer.draft.cancel();
    dropped.delete(answer.dropped.name);
  }
  if (id) await dismissKept(id);
  draw();
  if (document.activeElement === document.body)
    $(keptTexts().length ? '#kept-name' : '#main')!.focus({ preventScroll: true });
}
