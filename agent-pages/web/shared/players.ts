/** The players that the drawing now in progress took off the page, by item and address. */
export const taken = new Map<string, HTMLMediaElement>();

export function pauseHidden() {
  for (const player of document.querySelectorAll<HTMLMediaElement>('audio, video')) {
    if (!player.paused && !player.checkVisibility()) player.pause();
  }
}
// A fold that the user or a script closes draws nothing by itself. The event does not bubble.
globalThis.document?.addEventListener('toggle', pauseHidden, true);

export const playing = () =>
  [...document.querySelectorAll<HTMLMediaElement>('audio, video')].filter(
    (player) => !player.paused,
  );
