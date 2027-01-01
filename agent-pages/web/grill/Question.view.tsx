import type {
  ClipboardEventHandler,
  DragEventHandler,
  FormEventHandler,
  MouseEvent,
  MouseEventHandler,
  PointerEvent,
  ReactNode,
  Ref,
} from 'react';
import type { AttachmentView } from '../../attach.ts';
import { AttachmentChips } from '../shared/AttachmentChips.tsx';
import { Figures } from '../shared/Figures.tsx';
import { PanelAnswers, peerTags, rich } from '../shared/messages.tsx';
import type { Card } from './cards.ts';
import { Conflict } from './Conflict.tsx';
import { atEnd, type QuestionData } from './types.ts';

export function QuestionView({
  q,
  id,
  number,
  expanded,
  open,
  status,
  label,
  context,
  selected,
  notes,
  unclear,
  dropping,
  canAttach,
  picker,
  attachments,
  explanation,
  pickedButNotSent,
  saved,
  card,
  press,
  pick,
  clear,
  explain,
  openPicker,
  choose,
  write,
  leaveField,
  paste,
  dragOver,
  dragLeave,
  drop,
  removeAttachment,
}: {
  q: QuestionData;
  id: string;
  number: number;
  expanded: boolean;
  open: boolean;
  status: string;
  label: string;
  context: QuestionData['context'];
  selected: string[];
  notes: string;
  unclear: boolean;
  dropping: boolean;
  canAttach: boolean;
  picker: Ref<HTMLInputElement>;
  attachments: AttachmentView[];
  explanation: string;
  pickedButNotSent: boolean;
  saved: ReactNode;
  card: Card;
  press: (e: PointerEvent<HTMLInputElement>, label: string) => void;
  pick: (e: MouseEvent<HTMLInputElement>, label: string) => void;
  clear: MouseEventHandler<HTMLButtonElement>;
  explain: () => void;
  openPicker: () => void;
  choose: () => void;
  write: FormEventHandler<HTMLTextAreaElement>;
  leaveField: () => void;
  paste: ClipboardEventHandler<HTMLTextAreaElement>;
  dragOver: DragEventHandler<HTMLTextAreaElement>;
  dragLeave: () => void;
  drop: DragEventHandler<HTMLTextAreaElement>;
  removeAttachment?: (attachment: AttachmentView) => void;
}) {
  return (
    <details className="question" id={id} open={expanded} data-state={status}>
      <summary>
        <span className="n">{`Q${number}`}</span>
        <h3>
          {rich(q.header || q.question)}
          {q.escalated ? <span className="escalated">Your call</span> : null}
        </h3>
        <span className="state" title={open ? '' : label}>
          {status === 'new' ? <span className="fresh">{label}</span> : label}
        </span>
      </summary>
      <p className="text">{rich(q.question)}</p>
      <Figures item={id} contexts={context} />
      {q.panel.length ? <PanelAnswers panel={q.panel} /> : null}
      <fieldset>
        <legend>{q.multiSelect ? 'Pick any' : 'Pick one'}</legend>
        {q.options.map((o) => (
          <label key={o.label} className="option">
            <input
              type={q.multiSelect ? 'checkbox' : 'radio'}
              name={id}
              value={o.label}
              checked={selected.includes(o.label)}
              disabled={!open}
              onPointerDown={(e) => press(e, o.label)}
              onClick={(e) => pick(e, o.label)}
            />
            <span>
              {o.label}
              {o.recommended ? <span className="recommended">Recommended</span> : null}
              {peerTags(q.panel, o.label)}
            </span>
            {o.description ? <span className="desc">{rich(o.description)}</span> : null}
          </label>
        ))}
      </fieldset>
      <div className="question-tools">
        <label className="notes" htmlFor={`${id}-notes`}>
          Notes
          {canAttach ? (
            <span className="drop-hint">{' (paste or drop screenshots and files here)'}</span>
          ) : null}
        </label>
        <button
          type="button"
          className={selected.length ? 'quiet' : 'quiet reserved'}
          hidden={!open}
          aria-label="Clear selection"
          onClick={clear}
        >
          Clear<span className="wide"> selection</span>
        </button>
        <button
          type="button"
          className="quiet explain"
          aria-pressed={unclear}
          disabled={!open}
          title="Mark this question as unclear, so the agent explains it and asks again. Submit then sends no pick, only a note if you wrote one."
          onClick={explain}
        >
          Explain this
        </button>
        {canAttach ? (
          <>
            <button type="button" className="quiet attach" onClick={openPicker}>
              Attach
            </button>
            <input type="file" multiple hidden ref={picker} onChange={choose} />
          </>
        ) : null}
      </div>
      <textarea
        id={`${id}-notes`}
        rows={3}
        ref={atEnd}
        className={dropping ? 'dropping' : undefined}
        value={notes}
        readOnly={!open}
        onInput={write}
        onBlur={leaveField}
        onPaste={paste}
        onDragOver={dragOver}
        onDragLeave={dragLeave}
        onDrop={drop}
      ></textarea>
      <AttachmentChips attachments={attachments} notes={notes} onRemove={removeAttachment} />
      {explanation ? <div className="unsent">{explanation}</div> : null}
      {pickedButNotSent ? (
        <div className="unsent">Marked as unclear, so your pick was not sent.</div>
      ) : null}
      <div className="saved" aria-live="polite">
        {saved}
      </div>
      {open ? <Conflict card={card} name={`Q${number}`} /> : null}
    </details>
  );
}
