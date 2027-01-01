import type { Link } from '../../server.ts';
import { request } from './requests.ts';

type Named = { name: string };
export type Upload = Named & { cancel: () => void };
type Target = { failed: Named[]; uploads: Set<Upload> };
type Refusal = { failedAt?: number; failures?: Named[]; why: string };

/** Uploads a file through an attach link returned by the server. `uploads` holds it while it is on its way. */
export async function uploadAttachment(
  link: Link,
  query: URLSearchParams | string,
  file: File,
  uploads = new Set<Upload>(),
) {
  const ending = new AbortController();
  const upload = {
    name: file.name || 'file',
    cancel: () => ending.abort(new Error('you cancelled it')),
  };
  uploads.add(upload);
  try {
    return await request(`${link.href}?${query}`, {
      signal: ending.signal,
      method: link.method,
      headers: { 'content-type': file.type || 'application/octet-stream' },
      body: file,
    });
  } catch (err) {
    throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
      cancelled: ending.signal.aborted,
    });
  } finally {
    uploads.delete(upload);
  }
}

const names = (uploads: Iterable<Named>) => [...uploads].map(({ name }) => name).join(', ');
export const uploadingLine = (uploads: Set<Upload>) =>
  uploads.size ? `Uploading ${names(uploads)}…` : '';

const didNotUpload = (failures: Named[]) => `${names(failures)} did not upload`;

/** Notes a file that did not upload in the `failed` of its target. A Submit that `refusal` tells of may have waited for it. */
export function uploadFailed(
  { failed }: Pick<Target, 'failed'>,
  file: File,
  err: { cancelled?: boolean },
  refusal?: Refusal,
) {
  const failure = { name: file.name || 'file' };
  if (!err.cancelled) failed.push(failure);
  // The bar does not show why while it says that Submit got no reply, so the next Submit tells of the file.
  if (!refusal || refusal.failedAt) return;
  refusal.failures = [...(refusal.failures ?? []), failure];
  refusal.why = didNotUpload(refusal.failures);
}

/**
 * Throws while a file is on its way, and once for each that failed, because Submit would leave it behind unseen. The
 * page still showed the `told` failures when the user pressed Submit.
 */
export function requireUploaded(targets: Target[], told: Named[] = []) {
  for (const target of targets)
    target.failed = target.failed.filter((failure) => !told.includes(failure));
  const uploads = targets.flatMap((target) => [...target.uploads]);
  if (uploads.length)
    throw new Error(`${names(uploads)} ${uploads.length > 1 ? 'are' : 'is'} still uploading`);
  const failed = targets.flatMap((target) => target.failed.splice(0));
  if (failed.length) throw new Error(didNotUpload(failed));
}

export const OUTDATED = 'an answer changed on another page. Check it, then submit again.';

/** How long Submit waits for the server before the page says so. */
export const SLOW_MS = 500;
export const WAITS_FOR_SAVE = 'Waiting for your answers to save…';
export const WAITS_FOR_SUBMIT = 'Waiting for the server to take your answers…';
/** What "Explain this" does with an answer that is not sent yet. */
export const willExplain = (notes: string) =>
  `The agent will explain and ask again. ${notes.trim() ? 'Your note is sent; no option is.' : 'Submit does not send an option.'}`;

/** Inserts an attachment marker at the textarea's selection and returns the updated text. */
export function insertMarker(textarea: HTMLTextAreaElement, marker: string) {
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? textarea.value.length;
  const before = textarea.value.slice(0, start);
  const after = textarea.value.slice(end);
  const lead = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
  const trail = after.length === 0 || !/^\s/.test(after) ? ' ' : '';
  textarea.setRangeText(`${lead}${marker}${trail}`, start, end, 'end');
  return textarea.value;
}

/** Removes every occurrence of `marker` from `notes`, collapsing at most one adjacent space per removal. */
export function removeMarker(notes: string, marker: string) {
  let text = notes;
  for (let i = text.indexOf(marker); i !== -1; i = text.indexOf(marker)) {
    let start = i;
    let end = i + marker.length;
    if (text[end] === ' ') end += 1;
    else if (start > 0 && text[start - 1] === ' ') start -= 1;
    text = text.slice(0, start) + text.slice(end);
  }
  return text;
}
