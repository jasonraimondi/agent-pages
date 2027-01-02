import type { Answer } from './types.ts';
import { changed } from './answers.ts';
import { draw } from './desk.ts';
import { DOUBLE_TAP_MS, putOff } from './presses.ts';

type Choice = { label: string };
type Choices = { many: boolean; choices: Choice[] };

export function toggleAnswer(answer: Answer, open: boolean) {
  answer.opened = open;
}

export function pressChoice(answer: Answer, checked: boolean, label: string) {
  answer.pressed = checked ? label : null;
}

export function toggleEdit(
  answer: Answer,
  editing: boolean,
  isEdited: boolean,
  isNew: boolean,
  field: string,
) {
  answer.editing = !editing;
  if (!isEdited) answer.edit = null;
  draw();
  if (answer.editing) document.getElementById(isNew ? `${field}/title` : field)!.focus();
}
export function pickChoice(
  answer: Answer,
  parts: Choices,
  e: { currentTarget: HTMLInputElement },
  choice: Choice,
) {
  const input = e.currentTarget;
  // A second click on the chosen radio clears it.
  const on = input.checked && !(input.type === 'radio' && answer.pressed === choice.label);
  answer.pressed = null;
  const others = parts.many ? answer.picked.filter((label) => label !== choice.label) : [];
  const chosen = on ? [...others, choice.label] : others;
  changed(
    answer,
    { picked: parts.choices.map((c) => c.label).filter((label) => chosen.includes(label)) },
    0,
  );
}
export function clearChoice(answer: Answer, focusFirst: () => void) {
  changed(answer, { picked: [] }, 0);
  answer.clearedAt = performance.now();
  focusFirst();
}
export function moveLater(
  answer: Answer,
  later: { isSaving: boolean },
  { detail }: Pick<MouseEvent, 'detail'>,
) {
  // Later comes to the place of Clear, where the second tap of a double tap lands.
  if (later.isSaving || (detail > 0 && performance.now() - answer.clearedAt! < DOUBLE_TAP_MS))
    return;
  void putOff(answer, !answer.later);
}
export function toggleVeto(answer: Answer, field: string, e: { currentTarget: HTMLInputElement }) {
  const picked = e.currentTarget.checked ? ['Veto'] : [];
  answer.typesReason = false;
  changed(answer, { picked }, 0);
  if (picked.length) document.getElementById(field)!.focus();
}
export function typeReason(answer: Answer, e: { currentTarget: HTMLTextAreaElement }) {
  // The new words of a push clear the veto, and the field must not go when he then empties it to type another reason.
  answer.typesReason = true;
  changed(answer, { notes: e.currentTarget.value }, 600);
}
