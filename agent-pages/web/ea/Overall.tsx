import { useRef, useState } from 'react';
import { releaseInput } from '../../answer.mjs';
import { overall, overallDraft } from './answers.ts';
import { view } from './brief.ts';
import { OverallView } from './Overall.view.tsx';
import { savedClass, savedLine, leaveField } from './conflicts.ts';
import { typeNote, uploadOverallBatch, removeOverallAttachment } from './attachments.ts';

function useOverall() {
  const [droppingOverall, setDroppingOverall] = useState(false);
  const overallPicker = useRef<HTMLInputElement>(null);
  const canAttach = Boolean(view?.links.attach);

  function pasteOverall(e: React.ClipboardEvent) {
    if (!canAttach) return;
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.length === 0) return;
    e.preventDefault();
    uploadOverallBatch(files);
  }
  function dragOverOverall(e: React.DragEvent) {
    if (!canAttach) return;
    e.preventDefault();
    setDroppingOverall(true);
  }
  function dropOverall(e: React.DragEvent) {
    setDroppingOverall(false);
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length === 0 || !canAttach) return;
    e.preventDefault();
    uploadOverallBatch(files);
  }
  function chooseOverall() {
    if (!overallPicker.current?.files) return;
    uploadOverallBatch([...overallPicker.current.files]);
    overallPicker.current.value = '';
  }

  return {
    droppingOverall,
    overallPicker,
    canAttach,
    type: typeNote,
    pasteOverall,
    dragOverOverall,
    dropOverall,
    chooseOverall,
    overall,
    removeOverallAttachment,
    attach: () => overallPicker.current?.click(),
    leave: leaveField(overall, overallDraft, releaseInput),
    dragLeave: () => setDroppingOverall(false),
    saveClass: savedClass(overallDraft),
    saveLine: savedLine(overall, 'notes'),
  };
}

export type OverallProps = ReturnType<typeof useOverall>;

export function Overall() {
  const props = useOverall();
  return <OverallView {...props} />;
}
