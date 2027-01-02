import { useRef, useState } from 'react';
import type { AttachmentView } from '../../attach.ts';
import {
  answered,
  conflicts,
  edited,
  keepsSent,
  locked,
  showsSent,
  unanswered,
  wordsAsked,
} from '../../answer.mjs';
import { changed } from './answers.ts';
import { removeFile, uploadFiles } from './attachments.ts';
import { view } from './brief.ts';
import { clearChoice, moveLater, pickChoice, pressChoice, toggleAnswer } from './choices.ts';
import { leaveField, savedClass, savedLine } from './conflicts.ts';
import { ItemView, type Choice } from './Item.view.tsx';
import { PARTS } from './labels.ts';
import { pressOf } from './presses.ts';
import type { Answer } from './types.ts';

export function Item({ answer }: { answer: Answer }) {
  const { key, kind, item } = answer;
  const [dropping, setDropping] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  if (!view || 'decision' in item) return null;
  const parts =
    'question' in item
      ? {
          ...PARTS.question,
          legend: item.multiSelect ? 'Pick any' : 'Pick one',
          choices: item.options,
          many: item.multiSelect,
        }
      : 'level' in item
        ? PARTS.concern
        : PARTS.action;
  const conflictName: string = wordsAsked(kind, item).title;
  const isLocked = locked(answer);
  const canAttach = Boolean(view.links.attach) && !isLocked;
  const kept = keepsSent(answer);
  const hasConflict = conflicts(answer).length > 0;
  const failing = answer.draft.failing();
  const state = hasConflict
    ? 'conflict'
    : (failing ??
      (isLocked || kept || showsSent(answer) ? 'sent' : answered(answer) ? 'ready' : 'open'));
  const { picked, notes, unclear } = kept && answer.sent ? answer.sent : answer;
  const sent =
    (kept && answer.sent ? 'Blank, so your sent answer stays: ' : '✓ Sent: ') +
    [
      ...picked,
      edited(answer) ? `Edited ${item.draft ? 'comment' : 'message'}` : '',
      unclear ? 'Asked to explain' : '',
      notes.trim(),
    ]
      .filter(Boolean)
      .join(' · ');
  const notesId = `${key}/notes`;
  const focusFirst = () => document.getElementById(`${key}/${parts.choices[0].label}`)?.focus();
  const canPutOff = unanswered(answer);
  const later = pressOf(`later/${key}`, answer.later);

  const pick = (e: React.MouseEvent<HTMLInputElement>, choice: Choice) =>
    pickChoice(answer, parts, e, choice);
  const clear = () => clearChoice(answer, focusFirst);
  const toggleLater = (event: React.MouseEvent<HTMLButtonElement>) =>
    moveLater(answer, later, event);
  function change() {
    changed(
      answer,
      { picked: answer.picked, notes: answer.notes, edit: answer.edit, unclear: answer.unclear },
      0,
    );
    focusFirst();
  }
  function type(e: React.FormEvent<HTMLTextAreaElement>) {
    changed(answer, { notes: e.currentTarget.value }, 600);
  }
  const uploadBatch = (files: File[]) => uploadFiles(answer, notesId, files);

  function paste(e: React.ClipboardEvent) {
    if (!canAttach) return;
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.length === 0) return;
    e.preventDefault();
    uploadBatch(files);
  }
  function dragOver(e: React.DragEvent) {
    if (!canAttach) return;
    e.preventDefault();
    setDropping(true);
  }
  function drop(e: React.DragEvent) {
    setDropping(false);
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length === 0 || !canAttach) return;
    e.preventDefault();
    uploadBatch(files);
  }
  function choose() {
    if (!picker.current?.files) return;
    uploadBatch([...picker.current.files]);
    picker.current.value = '';
  }
  const removeAttachment = (attachment: AttachmentView) => removeFile(answer, notesId, attachment);

  function toggle(e: React.ToggleEvent<HTMLDetailsElement>) {
    if (e.target === e.currentTarget) toggleAnswer(answer, e.currentTarget.open);
  }
  return (
    <ItemView
      answer={answer}
      item={item}
      contexts={view.contexts[key]}
      parts={parts}
      conflictName={conflictName}
      isLocked={isLocked}
      canAttach={canAttach}
      hasConflict={hasConflict}
      failing={Boolean(failing)}
      state={state}
      sent={sent}
      unclear={Boolean(unclear)}
      notesId={notesId}
      dropping={dropping}
      picker={picker}
      canPutOff={canPutOff}
      later={later}
      showLater={Boolean(view.links.later)}
      showExplain={kind === 'question' && Boolean(view.links.explain) && !isLocked}
      toggle={toggle}
      pick={pick}
      clear={clear}
      toggleLater={toggleLater}
      change={change}
      type={type}
      paste={paste}
      dragOver={dragOver}
      drop={drop}
      choose={choose}
      removeAttachment={removeAttachment}
      press={(checked, label) => pressChoice(answer, checked, label)}
      explain={() => changed(answer, { unclear: !answer.unclear }, 0)}
      attach={() => picker.current?.click()}
      leave={leaveField(answer)}
      dragLeave={() => setDropping(false)}
      savedClass={savedClass(answer.draft)}
      saved={savedLine(answer, 'notes')}
    />
  );
}
