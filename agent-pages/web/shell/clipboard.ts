/** Reads a text out to the user of a screen reader. */
export function announce(text: string) {
  let live = document.querySelector('#tenants-live');
  if (!live) {
    live = document.createElement('span');
    live.id = 'tenants-live';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    document.body.append(live);
  }
  live.textContent = '';
  queueMicrotask(() => {
    live.textContent = text;
  });
}

/**
 * Puts text on the clipboard. Uses the Async Clipboard API on secure origins (including multi-type
 * `ClipboardItem`), falling back to a selection + `execCommand` copy over plain HTTP on a LAN.
 */
export async function copyText(text: string, types?: Record<string, string>) {
  if (isSecureContext && navigator.clipboard) {
    if (!types) return navigator.clipboard.writeText(text);
    if (navigator.clipboard.write && typeof ClipboardItem !== 'undefined') {
      try {
        const blobs = Object.fromEntries(
          Object.entries(types).map(([type, data]) => [type, new Blob([data], { type })]),
        );
        return await navigator.clipboard.write([new ClipboardItem(blobs)]);
      } catch {
        // Fall through to execCommand when a browser restricts ClipboardItem types.
      }
    }
  }
  const focused = document.activeElement;
  const area = document.createElement('textarea');
  area.value = text;
  // Read-only keeps a phone's keyboard closed, and a fixed box keeps the page from scrolling to it.
  area.readOnly = true;
  area.style.cssText = 'position: fixed; inset-block-start: 0; opacity: 0;';
  if (types) {
    area.addEventListener('copy', (e) => {
      e.preventDefault();
      for (const [type, data] of Object.entries(types)) e.clipboardData?.setData(type, data);
    });
  }
  document.body.append(area);
  area.select();
  area.setSelectionRange(0, text.length);
  const copied = document.execCommand('copy');
  area.remove();
  if (focused instanceof HTMLElement || focused instanceof SVGElement) focused.focus();
  if (!copied) throw new Error('the browser did not allow the copy');
}
