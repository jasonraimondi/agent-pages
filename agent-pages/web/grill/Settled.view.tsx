import type { ChangeEventHandler, FormEventHandler, ReactNode, Ref } from 'react';
import { rich } from '../shared/messages.tsx';
import type { Card } from './cards.ts';
import { Conflict } from './Conflict.tsx';
import type { Settled } from './types.ts';

export function SettledView({
  s,
  wordsId,
  id,
  open,
  showInput,
  vetoed,
  reason,
  field,
  toggle,
  card,
  saved,
  write,
  leaveField,
}: {
  s: Settled;
  wordsId: string;
  id: string;
  open: boolean;
  showInput: boolean;
  vetoed: boolean;
  reason: string;
  field: Ref<HTMLInputElement>;
  toggle: ChangeEventHandler<HTMLInputElement>;
  card: Card;
  saved: ReactNode;
  write: FormEventHandler<HTMLInputElement>;
  leaveField: () => void;
}) {
  return (
    <li className={vetoed ? 'vetoed' : undefined}>
      {open ? (
        <label className="veto">
          <input type="checkbox" aria-describedby={wordsId} checked={vetoed} onChange={toggle} />
          Veto
        </label>
      ) : (
        <span className="veto">{vetoed ? 'Vetoed' : 'Kept'}</span>
      )}
      <div>
        <span id={wordsId}>
          <span className="decision">
            <strong>{s.id}</strong> {rich(s.decision)}
          </span>
          {s.reason ? (
            <span className="why">
              {' — '}
              {rich(s.reason)}
            </span>
          ) : null}
        </span>
        {!showInput && vetoed && reason ? <div>{`Your reason: ${reason}`}</div> : null}
        <span className="saved" aria-live="polite">
          {' '}
          {saved}
        </span>
      </div>
      <input
        type="text"
        className="veto-reason"
        id={id}
        placeholder="Why veto it? (optional)"
        aria-label="Why veto it?"
        aria-describedby={wordsId}
        ref={field}
        hidden={!vetoed || !showInput}
        value={reason}
        readOnly={!open}
        onInput={write}
        onBlur={leaveField}
      />
      {open ? <Conflict card={card} name={s.id} /> : null}
    </li>
  );
}
