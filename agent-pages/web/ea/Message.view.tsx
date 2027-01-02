import { blocks, type clipboardTypes } from '../../message.mjs';
import { CopyButton } from '../shared/CopyButton.tsx';
import { elements } from '../shared/messages.tsx';
import { asWritten } from './asWritten.tsx';
import { atEnd } from './atEnd.ts';
import { linear } from './messages.ts';
import { NewTicket, type Ticket } from './NewTicket.tsx';
import type { Answer } from './types.ts';

type Props = {
  draft: Answer['item']['draft'];
  editing: boolean;
  field: string;
  toggle: string;
  noun: string;
  label: string;
  canUndo: boolean;
  canChange: boolean;
  agentHas?: string;
  mayBePosted: boolean;
  newer: boolean;
  offered?: string;
  isNewerOpen: boolean;
  ticket?: Ticket;
  text: string;
  value: string;
  mentions: string[];
  hiddenChars: boolean;
  removeHidden: () => void;
  toggleField: () => void;
  undo: () => void;
  toggleNewer: React.ToggleEventHandler<HTMLDetailsElement>;
  update: (next: string, delay: number) => void;
  type: React.FormEventHandler<HTMLTextAreaElement>;
  leave: () => void;
  getTypes: () => ReturnType<typeof clipboardTypes>;
  savedClass: string;
  saved: React.ReactNode;
};
export function MessageView({
  draft,
  editing,
  field,
  toggle,
  noun,
  label,
  canUndo,
  canChange,
  agentHas,
  mayBePosted,
  newer,
  offered,
  isNewerOpen,
  ticket,
  text,
  value,
  mentions,
  hiddenChars,
  removeHidden,
  toggleField,
  undo,
  toggleNewer,
  update,
  type,
  leave,
  getTypes,
  savedClass,
  saved,
}: Props) {
  const isNew = draft !== undefined && 'title' in draft;
  const show = (text: string) => (draft ? asWritten(text) : elements(blocks(text)));
  return (
    <div className="message">
      <header>
        <label htmlFor={editing ? (isNew ? `${field}/title` : field) : undefined}>{label}</label>
        {canUndo ? (
          <button type="button" onClick={undo}>
            {newer && offered ? 'Use newer' : 'Undo edits'}
          </button>
        ) : null}
        {canChange ? (
          <button
            key="edit"
            type="button"
            id={toggle}
            aria-describedby={agentHas}
            aria-label={`${editing ? 'Finish editing' : 'Edit'} the ${noun}`}
            onClick={toggleField}
          >
            {editing ? 'Finish editing' : 'Edit'}
          </button>
        ) : null}
        <CopyButton key="copy" label="Copy" name={`Copy the ${noun}`} getTypes={getTypes} />
      </header>
      {draft && !isNew ? <linear.DraftTicket draft={draft} /> : null}
      {draft && !isNew ? (
        <p className="change">
          <span>State</span> {draft.from} → <strong>{draft.to}</strong>
        </p>
      ) : null}
      {agentHas ? (
        <div className="newer" id={agentHas}>
          <span>The agent already has the edited text you sent</span>
        </div>
      ) : null}
      {mayBePosted ? (
        <div className="newer">
          <span>{`You sent an approval of this ${noun} before, so your EA may have ${isNew ? 'created' : 'posted'} it already`}</span>
        </div>
      ) : null}
      {newer && offered ? (
        <details className="newer" open={isNewerOpen} onToggle={toggleNewer}>
          <summary>{`The agent has a newer version of this ${noun}`}</summary>
          <div className="formatted">{show(offered)}</div>
        </details>
      ) : null}
      {newer && !offered ? (
        <div className="newer">
          <span>The agent has removed this message</span>
        </div>
      ) : null}
      {isNew && ticket ? (
        <NewTicket
          field={field}
          teams={draft.teams}
          ticket={ticket}
          editing={editing}
          canChange={canChange}
          change={update}
          leave={leave}
        />
      ) : null}
      {editing ? (
        <>
          <textarea
            ref={atEnd}
            key="field"
            id={field}
            aria-label={isNew ? 'Text' : undefined}
            rows={Math.max(3, text.split('\n').length)}
            value={value}
            onInput={type}
            onBlur={leave}
          ></textarea>
          <div className={savedClass} aria-live="polite">
            {saved}
          </div>
        </>
      ) : (
        <div key="text" className="formatted">
          {ticket && !ticket.text ? (
            <p className="notes">No text</p>
          ) : (
            show(ticket ? ticket.text : text)
          )}
        </div>
      )}
      {mentions.length ? (
        <p className="about">{`Can notify ${mentions.join(', ')} in Linear`}</p>
      ) : null}
      {hiddenChars ? (
        <p className="about">
          Your text has characters that do not show.{' '}
          <button type="button" onClick={removeHidden}>
            Remove them
          </button>
        </p>
      ) : null}
    </div>
  );
}
