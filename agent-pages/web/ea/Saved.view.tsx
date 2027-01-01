import type { ToggleEventHandler } from 'react';
import { AttachmentChips } from '../shared/AttachmentChips.tsx';
import { failedLine } from '../shared/failures.tsx';
import { rich } from '../shared/messages.tsx';
import { LineView, MessageText, type Delivery } from './ConversationParts.view.tsx';
import type { Idea } from './conversation-types.ts';

type Row = {
  idea: Idea;
  starting: boolean;
  problem: string;
  retrying: boolean;
  late: boolean;
  delivery: string;
  words?: Delivery[];
  selected?: string;
  showChoices: boolean;
  makeDisabled: boolean;
  makeLabel: string;
  onPick: (value: string) => void;
  onMake: () => void;
  onStart: () => void;
};
type Props = {
  open: boolean;
  onToggle: ToggleEventHandler<HTMLDetailsElement>;
  choices: { value: string; label: string }[];
  rows: Row[];
  howMade?: string;
};

export function SavedView({ open, onToggle, choices, rows, howMade }: Props) {
  return (
    <details
      className="saved-ideas"
      open={open}
      onToggle={(e) => {
        if (e.target === e.currentTarget) onToggle(e);
      }}
    >
      <summary>{`Saved for later (${rows.length})`}</summary>
      <ul>
        {rows.map(
          ({
            idea,
            words,
            problem,
            retrying,
            late,
            delivery,
            selected,
            showChoices,
            makeDisabled,
            makeLabel,
            starting,
            onPick,
            onMake,
            onStart,
          }) => (
            <li key={idea.id}>
              <MessageText text={idea.text} />
              <AttachmentChips attachments={idea.attachments} notes={idea.text} />
              {words?.length ? (
                <ol className="lines">
                  {words.map(({ line, ...shown }) => (
                    <LineView key={line.id} line={line} {...shown} />
                  ))}
                </ol>
              ) : null}
              {idea.answer ? <p className="notes">{rich(idea.answer)}</p> : null}
              {problem ? (
                <p className="delivery" role="status">
                  {failedLine(problem, retrying)}
                </p>
              ) : null}
              <div className="composer-tools">
                <span className={late ? 'delivery late' : 'delivery'}>{delivery}</span>
                {choices.length ? (
                  <>
                    {showChoices ? (
                      <label className="mode">
                        <span className="sr-only">Place and text of the ticket</span>
                        <select value={selected} onChange={(e) => onPick(e.currentTarget.value)}>
                          {choices.map(({ value, label }) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    <button key="make" type="button" aria-disabled={makeDisabled} onClick={onMake}>
                      {makeLabel}
                    </button>
                  </>
                ) : null}
                <button key="start" type="button" aria-disabled={starting} onClick={onStart}>
                  {starting ? 'Starting…' : 'Start'}
                </button>
              </div>
            </li>
          ),
        )}
      </ul>
      {howMade ? <p className="notes">{howMade}</p> : null}
    </details>
  );
}
