import {
  changedInput,
  conflicts,
  locked,
  releaseAnswer,
  releaseInput,
  takeTheirs,
} from '../../answer.mjs';
import { failedLine } from '../shared/failures.tsx';
import { uploadingLine } from '../shared/uploads.ts';
import { draw } from './desk.ts';
import { answers, overall, overallDraft } from './answers.ts';
import { clearRefusal } from './submit.ts';
import type { Draft, Answer, Note } from './types.ts';

export const savedClass = (draft: Draft) => (draft.unsaved() ? 'saved due' : 'saved');
export const savedLine = (target: Answer | Note, field = 'notes') => {
  if (
    target.held &&
    (field in target.held || (Object.keys(target.held).length > 0 && field === 'any'))
  ) {
    return 'Changed on another page. Leave this field to see the change.';
  }
  if (conflicts(target).length) return failedLine('Not saved: another page has a newer answer.');
  if (field === 'edit') return target.editSaved ?? '';
  return target.uploadError
    ? failedLine(target.uploadError)
    : uploadingLine(target.uploads) || target.saved;
};
export const leaveField =
  (target: Answer | Note, draft: Draft = target.draft!, release = releaseAnswer) =>
  () => {
    if (conflicts(target).length === 0) void draft.save();
    if (target.held && Object.keys(target.held).length > 0) {
      release(target);
      target.saved = '';
      if ('editSaved' in target) target.editSaved = '';
      draw();
    }
  };
export const isHolding = (target: Answer | Note) => Object.keys(target.held).length > 0;
/** Shows what another page saved in the fields that the user is not in, and returns whether there was any. */
export function releaseHeld(activeId: string | null | undefined) {
  let isReleased = false;
  for (const answer of answers.values()) {
    if (!isHolding(answer)) continue;
    if (activeId === `${answer.key}/notes` || activeId?.startsWith(`${answer.key}/message`))
      continue;
    releaseAnswer(answer);
    answer.saved = '';
    answer.editSaved = '';
    isReleased = true;
  }
  if (isHolding(overall) && activeId !== 'overall-notes') {
    releaseInput(overall);
    overall.saved = '';
    isReleased = true;
  }
  return isReleased;
}

export function chooseAnswer(answer: Answer, field: string, settle: (answer: Answer) => void) {
  settle(answer);
  answer.draft.outdate();
  if (locked(answer) || settle === takeTheirs) answer.typesReason = false;
  answer.saved = '';
  clearRefusal();
  if (changedInput(answer).length) answer.draft.changed(0);
  else answer.draft.cancel();
  draw();
  const target = [
    field,
    `${answer.key}/notes`,
    `${answer.key}/veto`,
    `${answer.key}/change`,
    `${answer.key}/summary`,
  ]
    .map((id) => document.getElementById(id))
    .find((el) => el?.checkVisibility());
  target?.focus();
}

export function chooseNote(settle: (note: typeof overall) => void) {
  settle(overall);
  overallDraft.outdate();
  overall.saved = '';
  clearRefusal();
  if (changedInput(overall).length) overallDraft.changed(0);
  else overallDraft.cancel();
  draw();
  document.getElementById('overall-notes')?.focus();
}
