import type { AttachmentView } from '../../attach.ts';
import type { MouseEvent } from 'react';
import { view } from './dialog.ts';
import { AttachmentChipsView } from './AttachmentChips.view.tsx';

type Props = {
  attachments?: AttachmentView[];
  notes: string;
  onRemove?: (attachment: AttachmentView) => void;
};

/** How the viewer shows an attachment, or undefined for a file that opens in a tab. */
const viewerKind = ({ kind, name }: AttachmentView) =>
  kind === 'image'
    ? 'image'
    : /\.(mp4|mov)$/i.test(name)
      ? 'video'
      : /\.(wav|mp3|m4a)$/i.test(name)
        ? 'audio'
        : undefined;

/** Renders chips for attachments whose markers remain in `notes`, with optional remove buttons. */
export function AttachmentChips({ attachments, notes, onRemove }: Props) {
  const shown = (attachments ?? []).filter((a) => notes.includes(a.marker));
  if (shown.length === 0) return null;
  const chips = shown.map((a) => {
    const kind = viewerKind(a);
    return {
      ...a,
      onClick: kind && ((e: MouseEvent<HTMLAnchorElement>) => view(e, kind, a.marker)),
      remove: onRemove && (() => onRemove(a)),
    };
  });
  return <AttachmentChipsView chips={chips} />;
}
