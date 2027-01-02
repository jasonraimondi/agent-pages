import type { MouseEvent } from 'react';
import { createElement } from 'react';
import { render } from './render.tsx';
import { playing } from './players.ts';
import { tellUse } from './uses.ts';
import { Viewer, type Kind } from './Viewer.tsx';

type OpenViewer = { dialog: HTMLDialogElement; opener: HTMLAnchorElement; isLeaving?: boolean };

/** The open viewer: the link that opened it, its dialog, and whether it `isLeaving` its entry of the history. */
export let viewer: OpenViewer | null = null;

/** Closes the viewer by leaving its entry of the history, as Back does. It stays until `popstate`, so that no click opens another in between. */
export function closeViewer() {
  if (!viewer) return;
  if (!history.state?.isViewer) return viewer.dialog.close();
  if (viewer.isLeaving) return;
  viewer.isLeaving = true;
  history.back();
}

/** An entry of the viewer shows nothing without it, so Forward, or Back from a later entry, goes on to the page before it. */
export function followHistory() {
  if (!history.state?.isViewer) viewer?.dialog.close();
  else if (!viewer) history.back();
}
globalThis.window?.addEventListener('popstate', followHistory);

/** Gives the focus back to what opened the viewer, or to the link to the same file that an update put in its place. */
function focusBack({ opener }: OpenViewer) {
  // The workstream that the user went to can have taken it. Safari gives it to `main` when he clicks a link.
  if (!document.activeElement?.matches('body, main')) return;
  const same = [...document.querySelectorAll<HTMLAnchorElement>('main a')].filter(
    (a) => a.href === opener.href,
  );
  for (const place of [opener, ...same, document.querySelector('main')]) {
    place?.focus({ preventScroll: true });
    if (document.activeElement === place) return;
  }
}

/** Opens the file of a link in the viewer. A click that asks for a tab or window is left to the browser. */
export function view(e: MouseEvent<HTMLAnchorElement>, kind: Kind, label: string) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const opener = e.currentTarget;
  if (kind !== 'image') for (const player of playing()) player.pause();
  // Outside of what the page draws, so that no update can take it away.
  const dialog = document.createElement('dialog');
  dialog.className = 'viewer';
  dialog.ariaLabel = label;
  const closed: OpenViewer = { opener, dialog };
  viewer = closed;
  render(
    createElement(Viewer, {
      closeViewer,
      kind,
      href: opener.href,
      label,
      thumbnail: opener.querySelector('img'),
    }),
    dialog,
  );
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeViewer();
  });
  dialog.addEventListener('close', () => {
    viewer = null;
    dialog.remove();
    focusBack(closed);
    // Chrome can close a dialog without asking first.
    if (history.state?.isViewer && !closed.isLeaving) history.back();
  });
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector<HTMLButtonElement>('.bar button')?.focus();
  history.pushState({ ...history.state, isViewer: true }, '');
  tellUse('viewer.open');
}
