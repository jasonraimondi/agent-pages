import type { MouseEventHandler, ReactNode } from 'react';
import { rich, UnreadLine } from '../shared/messages.tsx';
import { Actions } from './Actions.tsx';
import { Question } from './Question.tsx';
import { RoundNote } from './RoundNote.tsx';
import { Settled } from './Settled.tsx';
import type { RoundData } from './types.ts';

const STATUS = {
  open: 'Waiting on you',
  submitted: 'Submitted',
  aborted: 'Aborted',
  closed: 'Answered in chat',
};

// React writes hidden as a boolean. Find needs the actual attribute value.
function searchable(part: HTMLDivElement | null) {
  part?.setAttribute('hidden', 'until-found');
}

function Part({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  return (
    <div className="part" hidden={hidden} ref={hidden ? searchable : undefined}>
      {children}
    </div>
  );
}

export function RoundView({
  round,
  before,
  open,
  folded,
  title,
  past,
  unreadMessage,
  toggle,
  hiddenSettled,
  hiddenQuestions,
  hiddenNote,
  answered,
  isAllBlank,
  blankHint,
  hint,
}: {
  round: RoundData;
  before: number;
  open: boolean;
  folded: boolean;
  title: string;
  past: string;
  unreadMessage?: string;
  toggle: MouseEventHandler<HTMLButtonElement>;
  hiddenSettled: boolean;
  hiddenQuestions: boolean[];
  hiddenNote: boolean;
  answered: number;
  isAllBlank: boolean;
  blankHint: string;
  hint: string;
}) {
  return (
    <section
      className={['round', open ? '' : 'closed', folded ? 'folded' : ''].filter(Boolean).join(' ')}
      data-round={round.n}
    >
      <header>
        <h2>
          {open ? (
            rich(title)
          ) : (
            <button
              className="fold"
              type="button"
              aria-expanded={!folded}
              aria-describedby={`round-${round.n}-status`}
              onClick={toggle}
            >
              {rich(title)}
            </button>
          )}
        </h2>
        <span className="status" id={`round-${round.n}-status`}>
          {STATUS[round.status]}
          {round.closeNote ? <span className="close-note">{`: ${round.closeNote}`}</span> : null}
          {past ? ` · ${past}` : ''}
        </span>
        {round.status === 'submitted' ? <UnreadLine message={unreadMessage} /> : null}
      </header>
      {round.settled.length ? (
        <Part hidden={hiddenSettled}>
          <div className="settled-box">
            <h3 className="settled-heading">{round.settledHeading}</h3>
            <ul className="settled">
              {round.settled.map((s) => (
                <Settled key={s.id} round={round} s={s} />
              ))}
            </ul>
          </div>
        </Part>
      ) : null}
      <div className="questions">
        {round.questions.map((q, i) => (
          <Part key={q.id} hidden={hiddenQuestions[i]}>
            <Question round={round} q={q} number={before + i + 1} />
          </Part>
        ))}
      </div>
      <Part hidden={hiddenNote}>
        <RoundNote round={round} />
      </Part>
      {open ? (
        <Actions
          round={round}
          answered={answered}
          isAllBlank={isAllBlank}
          blankHint={blankHint}
          hint={hint}
        />
      ) : null}
    </section>
  );
}
