import { conflicts, keepMine, newerAnswer, takeNewer, takeTheirs } from '../../answer.mjs';
import { ConflictBanner } from '../shared/ConflictBanner.tsx';
import { overall } from './answers.ts';
import { chooseAnswer, chooseNote } from './conflicts.ts';
import type { Answer } from './types.ts';

export function ItemConflict({
  answer,
  name,
  field,
}: {
  answer: Answer;
  name: string;
  field: string;
}) {
  if (!conflicts(answer).length) return null;
  return (
    <ConflictBanner
      name={name}
      newer={newerAnswer(answer)}
      onKeepMine={() => chooseAnswer(answer, field, keepMine)}
      onTakeTheirs={() => chooseAnswer(answer, field, takeTheirs)}
    />
  );
}

export function OverallConflict() {
  if (!conflicts(overall).length) return null;
  return (
    <ConflictBanner
      name="the submission note"
      newer={newerAnswer(overall)}
      onKeepMine={() => chooseNote(keepMine)}
      onTakeTheirs={() => chooseNote(takeNewer)}
    />
  );
}
