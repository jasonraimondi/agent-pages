import { failedLine } from '../shared/failures.tsx';
import { rich } from '../shared/messages.tsx';
import { plural } from './desk.ts';
import { Item } from './Item.tsx';
import type { Answer } from './types.ts';
export function PutOffLineView({
  id: key,
  title,
  isSaving,
  problem,
  undo,
}: {
  id: string;
  title: string;
  isSaving: boolean;
  problem?: string;
  undo: () => void;
}) {
  return (
    <div className="put-off-line">
      <span id={`${key}/put-off`}>
        <strong>{rich(title)}</strong> is under Later.
      </span>
      <button
        type="button"
        id={`${key}/undo`}
        aria-describedby={`${key}/put-off`}
        aria-disabled={isSaving}
        onClick={undo}
      >
        Undo
      </button>
      <span role="status">{problem ? failedLine(problem) : null}</span>
    </div>
  );
}
export function LaterView({
  mine,
  toSubmit,
  held,
  open,
  toggle,
}: {
  mine: Answer[];
  toSubmit: number;
  held: number;
  open: boolean;
  toggle: React.ToggleEventHandler<HTMLDetailsElement>;
}) {
  return (
    <details className="later" open={open} onToggle={toggle}>
      <summary>
        Later <span>{mine.length}</span>
        <span className={toSubmit ? 'ready' : 'ready reserved'}>{`${toSubmit} ready`}</span>
        {held ? (
          <span className="held">{`${plural(held, 'task', 'tasks')} on this card ${held === 1 ? 'waits' : 'wait'} on you`}</span>
        ) : null}
      </summary>
      {mine.map((answer) => (
        <Item key={`${answer.key} ${answer.n}`} answer={answer} />
      ))}
    </details>
  );
}
