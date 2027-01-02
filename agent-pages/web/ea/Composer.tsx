import { useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from 'react';
import type { AttachmentView } from '../../attach.ts';
import { removeMarker } from '../shared/uploads.ts';
import type { Talk } from './conversation.ts';
import {
  ASK,
  fieldId,
  isMode,
  MODES,
  modesFor,
  ticketIn,
  type Work,
} from './conversation-types.ts';
import { ComposerView } from './Composer.view.tsx';

type Props = {
  talk: Talk;
  id: string;
  label: string;
  closable?: boolean;
  ws?: Work;
  cannot?: string;
  isLocal?: boolean;
};

export function Composer({
  talk,
  id,
  label,
  closable = false,
  ws,
  cannot = '',
  isLocal = false,
}: Props) {
  const own = talk.composer(id);
  const field = fieldId(id);
  const picker = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const ticket = ticketIn(id);
  const modes = modesFor(id);
  const canAttach = !ticket && Boolean(talk.getView()?.links.attach);

  function take(files?: FileList | null) {
    for (const file of files ?? []) void talk.upload(id, file);
  }
  function takeFrom(e: ClipboardEvent | DragEvent, files?: FileList) {
    if (!canAttach || !files?.length) return;
    e.preventDefault();
    take(files);
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (ws) talk.goOn(id, ws);
    else if (!cannot) talk.send(id);
  }
  function remove(a: AttachmentView) {
    talk.change(id, { text: removeMarker(own.text, a.marker) });
    document.getElementById(field)?.focus();
  }

  return (
    <ComposerView
      field={field}
      label={label}
      text={own.text}
      attachments={own.attachments}
      mode={own.mode}
      modes={modes}
      dropping={dropping}
      picker={picker}
      canAttach={canAttach}
      canClose={closable && !own.text}
      showModes={!ws && modes.length > 1}
      cards={id === ASK ? talk.getView()?.workstreams : undefined}
      about={talk.aboutOf(id) ?? ''}
      disabled={Boolean(cannot && !ws)}
      submitLabel={ws ? 'Go on there' : ticket ? `Start ${ticket}` : 'Send'}
      hint={ws ? undefined : (isLocal && MODES[own.mode].localHint) || MODES[own.mode].hint}
      error={own.error || (own.uploading ? 'Uploading…' : cannot)}
      onSubmit={submit}
      onRemove={remove}
      onClose={() => talk.close(id)}
      onInput={(e) => talk.change(id, { text: e.currentTarget.value })}
      onMode={(e) => {
        const mode = e.currentTarget.value;
        if (isMode(mode)) talk.change(id, { mode });
      }}
      onAbout={(e) => talk.change(id, { about: e.currentTarget.value || undefined })}
      onPaste={(e) => takeFrom(e, e.clipboardData?.files)}
      onDragOver={(e) => {
        if (canAttach) {
          e.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        takeFrom(e, e.dataTransfer?.files);
      }}
      onPick={() => picker.current?.click()}
      onFiles={(e) => {
        take(e.currentTarget.files);
        e.currentTarget.value = '';
      }}
    />
  );
}
