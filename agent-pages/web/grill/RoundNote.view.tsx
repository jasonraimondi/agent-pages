import type { FormEventHandler, ReactNode } from 'react';
import type { Card } from './cards.ts';
import { Conflict } from './Conflict.tsx';
import { atEnd } from './types.ts';

export function RoundNoteView({
  id,
  notes,
  open,
  hidden,
  card,
  saved,
  write,
  leaveField,
}: {
  id: string;
  notes: string;
  open: boolean;
  hidden: boolean;
  card: Card;
  saved: ReactNode;
  write: FormEventHandler<HTMLTextAreaElement>;
  leaveField: () => void;
}) {
  return (
    <div className="round-note" hidden={hidden}>
      <label className="notes" htmlFor={id}>
        Note on the whole round
      </label>
      <textarea
        id={id}
        rows={3}
        ref={atEnd}
        value={notes}
        readOnly={!open}
        onInput={write}
        onBlur={leaveField}
      ></textarea>
      <div className="saved" aria-live="polite">
        {saved}
      </div>
      {open ? <Conflict card={card} name="the round note" /> : null}
    </div>
  );
}
