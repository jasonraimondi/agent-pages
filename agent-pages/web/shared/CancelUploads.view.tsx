import type { MouseEventHandler } from 'react';

export function CancelUploadsView({
  onCancel,
}: {
  onCancel: MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <button type="button" className="cancel-upload" onClick={onCancel}>
      Cancel upload
    </button>
  );
}
