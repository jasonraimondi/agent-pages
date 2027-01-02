import type { RefObject } from 'react';
import type { Talk } from './conversation.ts';
import type { AskedQuestion } from './conversation-types.ts';
import { LineView, PendingView, type Delivery, type Pending } from './ConversationParts.view.tsx';
import { Question } from './Questions.tsx';

type Props = {
  talk: Talk;
  open: number;
  pending: Pending[];
  shown: AskedQuestion[];
  folded: AskedQuestion[];
  lost: boolean;
};

export function QuestionsView({ talk, open, pending, shown, folded, lost }: Props) {
  const list = (questions: AskedQuestion[]) =>
    questions.map((question) => <Question key={question.id} talk={talk} question={question} />);
  return (
    <section className="asked" aria-labelledby="asked-name">
      <h2 id="asked-name">
        Questions <span>{open ? `${open} open` : 'none open'}</span>
      </h2>
      {lost ? (
        <p className="notes">
          Some replies on this desk cannot be read, so one can be missing here.
        </p>
      ) : null}
      {pending.length ? (
        <ol className="lines">
          {pending.map((row) => (
            <PendingView key={row.message.key} {...row} />
          ))}
        </ol>
      ) : null}
      {list(shown)}
      {folded.length ? (
        <details>
          <summary>{`Answered (${folded.length})`}</summary>
          {list(folded)}
        </details>
      ) : null}
    </section>
  );
}

type QuestionProps = {
  id: string;
  name: string;
  lines: Delivery[];
  end: RefObject<HTMLDivElement | null>;
};

export function QuestionView({ id, name, lines, end }: QuestionProps) {
  return (
    <div id={id} role="group" aria-label={name} tabIndex={-1}>
      <ol className="lines">
        {lines.map((shown) => (
          <LineView key={shown.line.id} {...shown} />
        ))}
      </ol>
      <div ref={end} />
    </div>
  );
}
