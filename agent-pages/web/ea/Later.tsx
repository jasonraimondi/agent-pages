import { ready, wordsAsked } from '../../answer.mjs';
import { openFolds } from './desk.ts';
import { toggleFold } from './folds.ts';
import { pressOf, putOff } from './presses.ts';
import { LaterView, PutOffLineView } from './Later.view.tsx';
import type { Answer, Card } from './types.ts';

/** Stands at the place of an item that he put off. */
export function PutOffLine({ answer }: { answer: Answer }) {
  const { key, kind, item } = answer;
  const { isSaving, problem } = pressOf(`later/${key}`, answer.later);
  function undo() {
    if (!isSaving) void putOff(answer, false);
  }
  return (
    <PutOffLineView
      id={key}
      title={wordsAsked(kind, item).title}
      isSaving={isSaving}
      problem={problem}
      undo={undo}
    />
  );
}

/** What he put off on a card. He can answer it here, and no number counts it. */
export function Later({ ws, mine }: { ws: Card; mine: Answer[] }) {
  const foldKey = `${ws.id}/later`;
  const toSubmit = mine.filter(ready).length;
  const held = ws.tasks.filter(
    (t) => ['todo', 'doing'].includes(t.state) && !t.after.length && /^your?\b/i.test(t.waitsOn),
  ).length;
  function toggle(e: React.ToggleEvent<HTMLDetailsElement>) {
    if (e.target === e.currentTarget) toggleFold(foldKey)(e);
  }
  return (
    <LaterView
      mine={mine}
      toSubmit={toSubmit}
      held={held}
      open={openFolds.has(foldKey)}
      toggle={toggle}
    />
  );
}
