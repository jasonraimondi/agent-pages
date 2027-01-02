import { enterInput } from '../../answer.mjs';
import { insertMarker, removeMarker, uploadAttachment, uploadFailed } from '../shared/uploads.ts';
import type { AttachmentView } from '../../attach.ts';
import { draw } from './desk.ts';
import { overall, changed, overallDraft } from './answers.ts';
import { view } from './brief.ts';
import { refused, clearRefusal } from './submit.ts';
import type { Answer } from './types.ts';

async function upload(answer: Answer, notesId: string, file: File) {
  const link = view!.links.attach;
  if (!link) return;
  const query = new URLSearchParams({
    brief: String(view!.n),
    key: answer.key,
    name: file.name || 'pasted',
  });
  try {
    const upload = uploadAttachment(link, query, file, answer.uploads);
    draw();
    const attachment = (await upload) as AttachmentView;
    if (!answer.attachments.some((a) => a.marker === attachment.marker)) {
      answer.attachments = [...answer.attachments, attachment];
    }
    const textarea = document.getElementById(notesId);
    const nextNotes =
      textarea instanceof HTMLTextAreaElement && !textarea.readOnly
        ? insertMarker(textarea, attachment.marker)
        : answer.notes
          ? `${answer.notes} ${attachment.marker} `
          : `${attachment.marker} `;
    changed(answer, { notes: nextNotes }, 0, 'notes', true);
  } catch (err) {
    answer.uploadError = `Upload failed (${file.name || 'file'}): ${err instanceof Error ? err.message : String(err)}`;
    uploadFailed(
      answer,
      file,
      { cancelled: err instanceof Error && 'cancelled' in err && Boolean(err.cancelled) },
      refused ?? undefined,
    );
    draw();
  }
}
export function uploadFiles(answer: Answer, notesId: string, files: File[]) {
  answer.uploadError = '';
  answer.failed = [];
  files.forEach((file) => upload(answer, notesId, file));
}

export function removeFile(answer: Answer, notesId: string, attachment: AttachmentView) {
  const nextNotes = removeMarker(answer.notes, attachment.marker);
  changed(answer, { notes: nextNotes }, 0);
  document.getElementById(notesId)?.focus();
}

export function typeNote(e: { currentTarget: HTMLTextAreaElement }) {
  overall.uploadError = '';
  enterInput(overall, { notes: e.currentTarget.value });
  overallDraft.changed(600);
  clearRefusal();
  draw();
}
async function uploadOverall(file: File) {
  const link = view?.links.attach;
  if (!link) return;
  const query = new URLSearchParams({
    brief: String(view!.n),
    overall: '1',
    name: file.name || 'pasted',
  });
  try {
    const upload = uploadAttachment(link, query, file, overall.uploads);
    draw();
    const attachment = (await upload) as AttachmentView;
    if (!overall.attachments.some((a) => a.marker === attachment.marker)) {
      overall.attachments = [...overall.attachments, attachment];
    }
    const textarea = document.getElementById('overall-notes');
    const nextNotes =
      textarea instanceof HTMLTextAreaElement
        ? insertMarker(textarea, attachment.marker)
        : overall.input.notes
          ? `${overall.input.notes} ${attachment.marker} `
          : `${attachment.marker} `;
    enterInput(overall, { notes: nextNotes });
    overallDraft.changed(0);
    clearRefusal();
    draw();
  } catch (err) {
    overall.uploadError = `Upload failed (${file.name || 'file'}): ${err instanceof Error ? err.message : String(err)}`;
    uploadFailed(
      overall,
      file,
      { cancelled: err instanceof Error && 'cancelled' in err && Boolean(err.cancelled) },
      refused ?? undefined,
    );
    draw();
  }
}
export function uploadOverallBatch(files: File[]) {
  overall.uploadError = '';
  overall.failed = [];
  files.forEach(uploadOverall);
}

export function removeOverallAttachment(attachment: AttachmentView) {
  overall.uploadError = '';
  enterInput(overall, { notes: removeMarker(overall.input.notes, attachment.marker) });
  overallDraft.changed(0);
  clearRefusal();
  draw();
  document.getElementById('overall-notes')?.focus();
}
