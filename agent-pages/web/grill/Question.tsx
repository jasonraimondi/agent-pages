import {
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { conflicts } from '../../answer.mjs';
import type { AttachmentView } from '../../attach.ts';
import { acceptedBlank } from '../../blank.mjs';
import {
  insertMarker,
  removeMarker,
  uploadAttachment,
  uploadFailed,
  willExplain,
} from '../shared/uploads.ts';
import {
  answers,
  changed,
  leave,
  questionCard,
  questionId,
  savedLine,
  showsInput,
} from './cards.ts';
import { draw } from './draw.tsx';
import { isOpen, state } from './state.ts';
import { attachmentOf, messageOf, type QuestionData, type RoundData } from './types.ts';
import { QuestionView } from './Question.view.tsx';

/** The state and the words of a question in a round that is over. The agent gets those of a round closed in the chat too, but none of an aborted one. */
function finalAnswer(round: RoundData, q: QuestionData): [string, string] {
  const { selected, notes, unclear } = q.draft;
  const answer = [...(unclear ? ['Asked to explain'] : selected), notes.trim()]
    .filter(Boolean)
    .join(' · ');
  if (answer && round.status === 'submitted') return ['sent', `✓ Sent: ${answer}`];
  if (answer)
    return ['past', `${round.status === 'closed' ? 'Not submitted' : 'Not sent'}: ${answer}`];
  if (round.status === 'closed') return ['past', 'Answered in chat'];
  const accepted = acceptedBlank(round, q);
  return ['past', accepted === null ? '– Not answered' : `Skipped, went with: ${accepted}`];
}

export function Question({
  round,
  q,
  number,
}: {
  round: RoundData;
  q: QuestionData;
  number: number;
}) {
  const card = questionCard(round, q);
  const id = questionId(round, q);
  const open = isOpen(round);
  const showInput = showsInput(round, card);
  const { selected, notes, unclear } = showInput ? card.input : q.draft;
  const { attachments } = showInput ? card : q.draft;
  const failed = card.draft.failing();
  const [status, label] =
    !open && !showInput
      ? finalAnswer(round, q)
      : open && conflicts(card).length
        ? ['conflict', 'Not saved']
        : failed
          ? [failed, 'Not saved']
          : !open
            ? ['past', 'Not saved']
            : answers(card)
              ? ['answered', unclear ? 'To explain' : '✓ Ready']
              : card.isNew
                ? ['new', 'New']
                : ['unanswered', 'To answer'];
  const [dropping, setDropping] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const canAttach = Boolean(open && card.attach);

  function pick(e: MouseEvent<HTMLInputElement>, label: string) {
    const input = e.currentTarget;
    // A second click on the chosen radio clears it, so a question can go back to skipped.
    const on = input.checked && !(input.type === 'radio' && card.pressed === label);
    card.pressed = null;
    const others = q.multiSelect ? selected.filter((l) => l !== label) : [];
    const chosen = on ? [...others, label] : others;
    changed(card, { selected: q.options.map((o) => o.label).filter((l) => chosen.includes(l)) }, 0);
  }
  function clear(e: MouseEvent<HTMLButtonElement>) {
    e.currentTarget.closest('.question')?.querySelector('input')?.focus();
    changed(card, { selected: [] }, 0);
  }
  async function upload(file: File) {
    const sessionId = state.shown?.id;
    if (!card.attach || !sessionId) return;
    const query = new URLSearchParams({
      session: sessionId,
      round: String(round.n),
      id: q.id,
      name: file.name || 'pasted',
    });
    try {
      const upload = uploadAttachment(card.attach, query, file, card.uploads);
      draw();
      const attachment = attachmentOf(await upload);
      if (!card.attachments.some((a) => a.marker === attachment.marker)) {
        card.attachments = [...card.attachments, attachment];
      }
      // Resolve the live textarea by id after await so switching sessions cannot clobber a detached ref.
      const live = state.shown?.id === sessionId ? document.getElementById(card.field) : null;
      const nextNotes =
        live instanceof HTMLTextAreaElement && !live.readOnly
          ? insertMarker(live, attachment.marker)
          : card.input.notes
            ? `${card.input.notes} ${attachment.marker} `
            : `${attachment.marker} `;
      changed(card, { notes: nextNotes }, 0, true);
    } catch (err) {
      card.uploadError = `Upload failed (${file.name || 'file'}): ${messageOf(err)}`;
      const { refused } = state;
      const isRefusedHere = refused?.what === 'submitted' && refused.key === card.submitKey;
      const cancelled = err instanceof Error && 'cancelled' in err && err.cancelled === true;
      uploadFailed(card, file, { cancelled }, isRefusedHere ? refused : undefined);
      draw();
    }
  }
  function uploadBatch(files: File[]) {
    card.uploadError = '';
    card.failed = [];
    files.forEach(upload);
  }
  function paste(e: ClipboardEvent<HTMLTextAreaElement>) {
    if (!canAttach) return;
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.length === 0) return;
    e.preventDefault();
    uploadBatch(files);
  }
  function dragOver(e: DragEvent<HTMLTextAreaElement>) {
    if (!canAttach || state.dragged) return;
    e.preventDefault();
    setDropping(true);
  }
  function drop(e: DragEvent<HTMLTextAreaElement>) {
    setDropping(false);
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length === 0 || !canAttach) return;
    e.preventDefault();
    uploadBatch(files);
  }
  function choose() {
    const input = picker.current;
    if (!input?.files) return;
    uploadBatch([...input.files]);
    input.value = '';
  }
  function removeAttachment(attachment: AttachmentView) {
    const nextNotes = removeMarker(card.input.notes, attachment.marker);
    changed(card, { notes: nextNotes }, 0);
    document.getElementById(card.field)?.focus();
  }

  function press(e: PointerEvent<HTMLInputElement>, label: string) {
    card.pressed = e.currentTarget.checked ? label : null;
  }
  function write(e: FormEvent<HTMLTextAreaElement>) {
    changed(card, { notes: e.currentTarget.value }, 600);
  }

  return (
    <QuestionView
      q={q}
      id={id}
      number={number}
      expanded={card.open}
      open={open}
      status={status}
      label={label}
      context={card.context}
      selected={selected}
      notes={notes}
      unclear={unclear}
      dropping={dropping}
      canAttach={canAttach}
      picker={picker}
      attachments={attachments}
      explanation={unclear && open ? willExplain(notes) : ''}
      pickedButNotSent={unclear && !open && round.status !== 'aborted' && selected.length > 0}
      saved={showInput ? savedLine(card) : ''}
      card={card}
      press={press}
      pick={pick}
      clear={clear}
      explain={() => changed(card, { unclear: !unclear }, 0)}
      openPicker={() => picker.current?.click()}
      choose={choose}
      write={write}
      leaveField={() => leave(card)}
      paste={paste}
      dragOver={dragOver}
      dragLeave={() => setDropping(false)}
      drop={drop}
      removeAttachment={open ? removeAttachment : undefined}
    />
  );
}
