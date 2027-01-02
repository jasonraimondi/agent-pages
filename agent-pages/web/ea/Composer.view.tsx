import type {
  ChangeEventHandler,
  ClipboardEventHandler,
  DragEventHandler,
  FormEventHandler,
  RefObject,
} from 'react';
import type { AttachmentView } from '../../attach.ts';
import type { Mode } from '../../ea/conversation.ts';
import { AttachmentChips } from '../shared/AttachmentChips.tsx';
import { MODES, type Work } from './conversation-types.ts';

type Props = {
  field: string;
  label: string;
  text: string;
  mode: Mode;
  modes: Mode[];
  attachments: AttachmentView[];
  dropping: boolean;
  picker: RefObject<HTMLInputElement | null>;
  canAttach: boolean;
  canClose: boolean;
  showModes: boolean;
  cards?: Work[];
  about: string;
  disabled: boolean;
  submitLabel: string;
  hint?: string;
  error: string;
  onSubmit: FormEventHandler<HTMLFormElement>;
  onRemove: (a: AttachmentView) => void;
  onClose: () => void;
  onInput: FormEventHandler<HTMLTextAreaElement>;
  onMode: ChangeEventHandler<HTMLSelectElement>;
  onAbout: ChangeEventHandler<HTMLSelectElement>;
  onPaste: ClipboardEventHandler<HTMLTextAreaElement>;
  onDragOver: DragEventHandler<HTMLTextAreaElement>;
  onDragLeave: DragEventHandler<HTMLTextAreaElement>;
  onDrop: DragEventHandler<HTMLTextAreaElement>;
  onPick: () => void;
  onFiles: ChangeEventHandler<HTMLInputElement>;
};

// Restored text starts with the caret at the end. A redraw must leave the user's selection alone.
function startAtEnd(field: HTMLTextAreaElement | null) {
  if (field?.value) field.setSelectionRange(field.value.length, field.value.length);
}

export function ComposerView({
  field,
  label,
  text,
  mode,
  modes,
  attachments,
  dropping,
  picker,
  canAttach,
  canClose,
  showModes,
  cards,
  about,
  disabled,
  submitLabel,
  hint,
  error,
  onSubmit,
  onRemove,
  onClose,
  onInput,
  onMode,
  onAbout,
  onPaste,
  onDragOver,
  onDragLeave,
  onDrop,
  onPick,
  onFiles,
}: Props) {
  return (
    <form className="composer" onSubmit={onSubmit}>
      <label className="notes" htmlFor={field}>
        {label}
      </label>
      <textarea
        id={field}
        rows={2}
        className={dropping ? 'dropping' : undefined}
        value={text}
        aria-describedby={`${field}/error`}
        ref={startAtEnd}
        onInput={onInput}
        onPaste={onPaste}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      />
      <AttachmentChips attachments={attachments} notes={text} onRemove={onRemove} />
      <div className="composer-tools">
        {showModes ? (
          <label className="mode">
            <span className="sr-only">Mode</span>
            <select aria-describedby={`${field}/hint`} value={mode} onChange={onMode}>
              {modes.map((value) => (
                <option key={value} value={value}>
                  {MODES[value].label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {cards?.length ? (
          <label className="mode">
            <span className="sr-only">The card that it is about</span>
            <select value={about} onChange={onAbout}>
              <option value="">About no card</option>
              {cards.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {canAttach ? (
          <>
            <button type="button" onClick={onPick}>
              Attach
            </button>
            <input type="file" multiple hidden ref={picker} onChange={onFiles} />
          </>
        ) : null}
        {canClose ? (
          <button type="button" onClick={onClose}>
            Close
          </button>
        ) : null}
        <button type="submit" className="primary" aria-disabled={disabled ? 'true' : undefined}>
          {submitLabel}
        </button>
      </div>
      <p id={`${field}/hint`} className="notes">
        {hint}
      </p>
      <p id={`${field}/error`} className="problem" role="status">
        {error}
      </p>
    </form>
  );
}
