import type { AttachmentView } from '../../attach.ts';
import type { Item as BriefItem } from '../../ea/brief.ts';
import type { Shown } from '../../excerpt.ts';
import { AttachmentChips } from '../shared/AttachmentChips.tsx';
import { CopyButton } from '../shared/CopyButton.tsx';
import { failedLine } from '../shared/failures.tsx';
import { Figures } from '../shared/Figures.tsx';
import { PanelAnswers, peerTags, rich } from '../shared/messages.tsx';
import { willExplain } from '../shared/uploads.ts';
import { atEnd } from './atEnd.ts';
import { ItemConflict } from './Conflicts.tsx';
import { Message } from './Message.tsx';
import type { pressOf } from './presses.ts';
import type { Answer } from './types.ts';

export type Choice = { label: string; recommended?: boolean; description?: string };
type Props = {
  answer: Answer;
  item: BriefItem['item'];
  contexts?: Shown[];
  parts: { choices: Choice[]; legend?: string; many: boolean; across: boolean; todo: string };
  conflictName: string;
  isLocked: boolean;
  canAttach: boolean;
  hasConflict: boolean;
  failing: boolean;
  state: string;
  sent: string;
  unclear: boolean;
  notesId: string;
  dropping: boolean;
  picker: React.RefObject<HTMLInputElement | null>;
  canPutOff: boolean;
  later: ReturnType<typeof pressOf>;
  showLater: boolean;
  showExplain: boolean;
  toggle: React.ToggleEventHandler<HTMLDetailsElement>;
  pick: (e: React.MouseEvent<HTMLInputElement>, choice: Choice) => void;
  clear: () => void;
  toggleLater: React.MouseEventHandler<HTMLButtonElement>;
  change: () => void;
  type: React.FormEventHandler<HTMLTextAreaElement>;
  paste: React.ClipboardEventHandler;
  dragOver: React.DragEventHandler;
  drop: React.DragEventHandler;
  choose: () => void;
  removeAttachment: (attachment: AttachmentView) => void;
  press: (checked: boolean, label: string) => void;
  explain: () => void;
  attach: () => void;
  leave: () => void;
  dragLeave: () => void;
  savedClass: string;
  saved: React.ReactNode;
};
export function ItemView({
  answer,
  item,
  contexts,
  parts,
  conflictName,
  isLocked,
  canAttach,
  hasConflict,
  failing,
  state,
  sent,
  unclear,
  notesId,
  dropping,
  picker,
  canPutOff,
  later,
  showLater,
  showExplain,
  toggle,
  pick,
  clear,
  toggleLater,
  change,
  type,
  paste,
  dragOver,
  drop,
  choose,
  removeAttachment,
  press,
  explain,
  attach,
  leave,
  dragLeave,
  savedClass,
  saved,
}: Props) {
  const { key, kind } = answer;
  return (
    <details
      className="item"
      data-answer={key}
      open={answer.opened}
      data-state={state}
      onToggle={toggle}
    >
      <summary id={`${key}/summary`}>
        {'level' in item ? (
          <span className={`tag ${item.level}`}>
            {item.level[0].toUpperCase() + item.level.slice(1)}
          </span>
        ) : null}
        <h4>
          {rich(conflictName)}
          {'question' in item && item.escalated ? (
            <span className="tag escalated">Your call</span>
          ) : null}
        </h4>
        <span className="state" title={state === 'sent' ? sent : ''}>
          {hasConflict ? (
            'Not saved'
          ) : state === 'sent' ? (
            sent
          ) : answer.badge != null ? (
            <span className="fresh">{answer.badge}</span>
          ) : failing ? (
            'Not saved'
          ) : state !== 'ready' ? (
            parts.todo
          ) : unclear ? (
            'To explain'
          ) : (
            '✓ Ready'
          )}
        </span>
      </summary>

      {'question' in item ? (
        <p>{rich(item.question)}</p>
      ) : item.detail ? (
        <p>{rich(item.detail)}</p>
      ) : null}
      <Figures item={key} contexts={contexts} />
      {'level' in item ? (
        <p className="proposal">
          <span className="label">Proposal</span>
          {rich(item.proposal)}
        </p>
      ) : null}
      {'question' in item && item.panel ? <PanelAnswers panel={item.panel} /> : null}
      {('question' in item ? item.draft : 'command' in item && (item.message || answer.edit)) ? (
        <Message answer={answer} />
      ) : null}
      {'command' in item && item.command ? (
        <div className="command">
          <pre>{item.command}</pre>
          <CopyButton label="Copy" name="Copy the command" text={item.command} />
        </div>
      ) : null}

      <fieldset className={parts.across ? 'across' : undefined}>
        {parts.legend ? <legend>{parts.legend}</legend> : null}
        {parts.choices.map((c) => (
          <label key={c.label} className="option">
            <input
              type={parts.many ? 'checkbox' : 'radio'}
              name={key}
              id={`${key}/${c.label}`}
              value={c.label}
              checked={answer.picked.includes(c.label)}
              disabled={isLocked}
              onPointerDown={(e) => {
                press(e.currentTarget.checked, c.label);
              }}
              onClick={(e) => pick(e, c)}
            />
            <span>
              {c.label}
              {c.recommended ? <span className="recommended">Recommended</span> : null}
              {peerTags('question' in item ? (item.panel ?? []) : [], c.label)}
            </span>
            {c.description ? <span className="desc">{rich(c.description)}</span> : null}
          </label>
        ))}
      </fieldset>
      <div className="tools">
        <label className="notes" htmlFor={notesId}>
          Notes
          {canAttach ? (
            <span className="drop-hint">{' (paste or drop screenshots and files here)'}</span>
          ) : null}
        </label>
        <span className="shared">
          <button
            type="button"
            className={answer.picked.length ? 'quiet' : 'quiet reserved'}
            hidden={isLocked || kind === 'action'}
            aria-label="Clear selection"
            onClick={clear}
          >
            Clear<span className="wide"> selection</span>
          </button>
          {showLater ? (
            <button
              type="button"
              id={`${key}/later`}
              className={canPutOff ? 'quiet put-off' : 'quiet put-off reserved'}
              hidden={isLocked && !canPutOff}
              aria-pressed={later.isOn}
              aria-disabled={later.isSaving}
              title={
                later.isOn
                  ? 'Press again, and it waits on you again.'
                  : 'It waits on you no longer, and stays on this card under Later. It approves nothing.'
              }
              onClick={toggleLater}
            >
              Later
            </button>
          ) : null}
        </span>
        {showExplain ? (
          <button
            type="button"
            className="quiet explain"
            aria-pressed={answer.unclear}
            title="Mark this question as unclear, so the agent explains it and asks again. Submit then sends no pick, only a note if you wrote one."
            onClick={explain}
          >
            Explain this
          </button>
        ) : null}
        {canAttach ? (
          <>
            <button type="button" className="quiet attach" onClick={attach}>
              Attach
            </button>
            <input type="file" multiple hidden ref={picker} onChange={choose} />
          </>
        ) : null}
        <button type="button" hidden={!isLocked} onClick={change}>
          Change
        </button>
      </div>
      <textarea
        ref={atEnd}
        id={notesId}
        rows={3}
        className={dropping ? 'dropping' : undefined}
        value={answer.notes}
        readOnly={isLocked}
        onInput={type}
        onBlur={leave}
        onPaste={paste}
        onDragOver={dragOver}
        onDragLeave={dragLeave}
        onDrop={drop}
      ></textarea>
      <AttachmentChips
        attachments={answer.attachments}
        notes={answer.notes}
        onRemove={isLocked ? undefined : removeAttachment}
      />
      {!isLocked && answer.unclear ? (
        <div className="unsent">{willExplain(answer.notes)}</div>
      ) : null}
      <div className={savedClass} aria-live="polite">
        {later.problem ? failedLine(later.problem) : saved}
      </div>
      <ItemConflict
        answer={answer}
        name={conflictName}
        field={answer.editing ? `${key}/message` : notesId}
      />
    </details>
  );
}
