import type { MouseEventHandler, ReactNode } from 'react';
import { CancelUploads } from '../shared/CancelUploads.tsx';
import type { Upload } from '../shared/uploads.ts';

export function ActionsView({
  abort,
  stopAsking,
  confirming,
  submit,
  hint,
  blankHint,
  status,
  uploads,
  submitting,
  label,
}: {
  abort: MouseEventHandler<HTMLButtonElement>;
  stopAsking: () => void;
  confirming: boolean;
  submit: MouseEventHandler<HTMLButtonElement>;
  hint: string;
  blankHint: string;
  status: ReactNode;
  uploads: Upload[];
  submitting: boolean;
  label: string;
}) {
  return (
    <>
      <div className="part ending">
        <button className="danger" type="button" onClick={abort} onBlur={stopAsking}>
          End grill
        </button>
        <span role="status">{confirming ? 'Press again to end. Nothing is sent.' : ''}</span>
      </div>
      <p className="submit-hint">{hint}</p>
      <div className="actions">
        <span className="count">
          <span className="short">{blankHint}</span>
          <span className="full">{[blankHint, hint].filter(Boolean).join(' ')}</span>{' '}
          <span role="status">{status}</span>
        </span>
        {uploads.length ? <CancelUploads uploads={uploads} /> : null}
        <button className="primary" type="button" aria-disabled={submitting} onClick={submit}>
          {label}
        </button>
      </div>
    </>
  );
}
