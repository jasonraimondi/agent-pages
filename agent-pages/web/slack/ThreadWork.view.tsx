import type { ReactNode } from 'react';
import type { ThreadCard } from '../../ea/server.ts';
import { StartForm, type FormProps } from './StartForm.tsx';
import { failedLine } from '../shared/failures.tsx';
import { fieldId } from './StartForm.view.tsx';
import type { Draft } from './start-drafts.ts';

type Props = {
  id: string;
  from: string;
  card?: Omit<ThreadCard, 'thread' | 'at'>;
  label: string;
  canOpen: boolean;
  onOpen: () => void;
  children?: ReactNode;
  form: FormProps | null;
};

export function ThreadWorkView({ id, from, card, label, canOpen, onOpen, children, form }: Props) {
  return (
    <>
      {card ? (
        <p className="work">
          {label}: <a href={card.href}>{card.name}</a>
          {card.repository ? (
            <>
              {' '}
              <span className="notes">{card.repository}</span>
            </>
          ) : null}
        </p>
      ) : null}
      <div className="thread-tools">
        {children}
        {canOpen ? (
          <button
            type="button"
            id={fieldId(id, 'open')}
            aria-label={`Start or link the thread of ${from}`}
            onClick={onOpen}
          >
            Start or link
          </button>
        ) : null}
      </div>
      {form ? <StartForm {...form} /> : null}
    </>
  );
}

export function LeftView({
  left,
  onClose,
}: {
  left: [string, Draft][];
  onClose: (id: string) => void;
}) {
  if (!left.length) return null;
  return (
    <>
      <h2>Typed for threads that are not in the list now</h2>
      <ul>
        {left.map(([id, { text, sent, late, error }]) => (
          <li key={id}>
            <p className="typed">{text || 'No words'}</p>
            <p className="notes" role="status">
              {sent
                ? late
                  ? failedLine(late, true)
                  : 'Sending…'
                : error
                  ? failedLine(error)
                  : null}
            </p>
            {sent ? null : (
              <div className="thread-tools">
                <button type="button" onClick={() => onClose(id)}>
                  Discard
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
