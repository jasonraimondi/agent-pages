import type { MouseEvent } from 'react';
import type { Upload } from './uploads.ts';
import { CancelUploadsView } from './CancelUploads.view.tsx';

/** The way out for an upload that hangs, for which Submit waits. It stands beside the Submit button. */
export function CancelUploads({ uploads }: { uploads: Upload[] }) {
  function cancel(e: MouseEvent<HTMLButtonElement>) {
    const bar = e.currentTarget.parentElement;
    bar?.querySelector<HTMLElement>('.primary')?.focus();
    for (const upload of uploads) upload.cancel();
  }
  return <CancelUploadsView onCancel={cancel} />;
}
