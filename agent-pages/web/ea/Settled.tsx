import { keepsSent, locked } from '../../answer.mjs';
import { changed } from './answers.ts';
import { toggleVeto, typeReason } from './choices.ts';
import { leaveField, savedClass, savedLine } from './conflicts.ts';
import type { Answer } from './types.ts';
import { SettledView } from './Settled.view.tsx';
/** A decision made without the user, with its veto. */
export function Settled({ answer }: { answer: Answer }) {
  const { key, item, notes } = answer;
  if (!('decision' in item)) return null;
  const isLocked = locked(answer);
  const kept = keepsSent(answer);
  const vetoed = answer.picked.length > 0;
  const box = `${key}/veto`;
  const field = `${key}/notes`;
  const words = `${key}/words`;

  const toggle = (event: React.ChangeEvent<HTMLInputElement>) => toggleVeto(answer, field, event);
  const type = (event: React.FormEvent<HTMLTextAreaElement>) => typeReason(answer, event);
  function change() {
    changed(answer, { picked: answer.picked, notes }, 0);
    document.getElementById(box)?.focus();
  }

  return (
    <SettledView
      answer={answer}
      item={item}
      isLocked={isLocked}
      kept={kept}
      vetoed={vetoed}
      box={box}
      field={field}
      words={words}
      toggle={toggle}
      type={type}
      change={change}
      leave={leaveField(answer)}
      saved={savedLine(answer, 'notes')}
      savedClass={savedClass(answer.draft)}
    />
  );
}
