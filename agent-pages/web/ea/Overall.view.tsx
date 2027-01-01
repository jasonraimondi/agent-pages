import { OverallConflict } from './Conflicts.tsx';
import { AttachmentChips } from '../shared/AttachmentChips.tsx';
import type { OverallProps } from './Overall.tsx';

function startAtEnd(field: HTMLTextAreaElement | null) {
  if (field?.value) field.setSelectionRange(field.value.length, field.value.length);
}

export function OverallView({
  droppingOverall,
  overallPicker,
  canAttach,
  type,
  pasteOverall,
  dragOverOverall,
  dropOverall,
  chooseOverall,
  overall,
  removeOverallAttachment,
  attach,
  leave,
  dragLeave,
  saveClass,
  saveLine,
}: OverallProps) {
  return (
    <>
      <div className="tools">
        <label id="overall-label" className="notes" htmlFor="overall-notes">
          Note with your answers
          {canAttach ? (
            <span className="drop-hint">{' (paste or drop screenshots and files here)'}</span>
          ) : null}
        </label>
        {canAttach ? (
          <>
            <button type="button" className="quiet attach" onClick={attach}>
              Attach
            </button>
            <input type="file" multiple hidden ref={overallPicker} onChange={chooseOverall} />
          </>
        ) : null}
      </div>
      <textarea
        ref={startAtEnd}
        id="overall-notes"
        rows={3}
        className={droppingOverall ? 'dropping' : undefined}
        value={overall.input.notes}
        onInput={type}
        onBlur={leave}
        onPaste={pasteOverall}
        onDragOver={dragOverOverall}
        onDragLeave={dragLeave}
        onDrop={dropOverall}
      ></textarea>
      <AttachmentChips
        attachments={overall.attachments}
        notes={overall.input.notes}
        onRemove={removeOverallAttachment}
      />
      <div className={saveClass} aria-live="polite">
        {saveLine}
      </div>
      <OverallConflict />
    </>
  );
}
