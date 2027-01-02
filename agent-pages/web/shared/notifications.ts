import type { Notice } from '../../server.ts';
import { rootUrl } from '../shell/root.ts';
import { notificationState } from '../../settings.mjs';

/** Focuses the page on click. */
function sendNotification(title: string, options: NotificationOptions, onClick?: () => void) {
  try {
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      onClick?.();
      n.close();
    };
  } catch {
    // Mobile browsers can expose Notification while refusing direct construction.
  }
}

const NOTIFIED = 'notified-block:';
const NOTIFIED_MS = 7 * 24 * 60 * 60_000;
/** By then a tab on which the user sees the event has said so, also when it heard of it last. */
const SEEN_MS = 1_000;
/** By then every tab sees what another one wrote to `localStorage`, which can take a moment. */
const STORED_MS = 5_000;

/** The path of the event stream, which every tab shares, whatever tenant it shows. */
export const STREAM_PATH = new URL('stream', rootUrl).pathname.replace(/\/t\/[^/]+\//, '/');
export const STREAM_LOCK = `agent-pages-sse-lock:${STREAM_PATH}`;

/** Every connected tab holds the lock of the stream or waits for it. */
async function isOnlyTab() {
  const { held = [], pending = [] } = await navigator.locks.query();
  return [...held, ...pending].filter(({ name }) => name === STREAM_LOCK).length <= 1;
}

/**
 * Shows a browser notification when the user has turned them on. Each tab of the browser learns of the event, and the
 * first one to get here tells him, or none when one of them says that he sees it there. The only tab does not wait for
 * others, because the news would be lost if it left its page meanwhile.
 */
export async function notifyOnce(
  event: string,
  title: string,
  options: NotificationOptions,
  { isSeen = false, onClick }: { isSeen?: boolean; onClick?: () => void } = {},
) {
  if (notificationState() !== 'on') return;
  if (!isSeen && !(await isOnlyTab()))
    await new Promise((done) => {
      setTimeout(done, SEEN_MS);
    });
  void navigator.locks.request(`agent-pages-notify:${event}`, { ifAvailable: true }, (lock) => {
    if (!lock) return;
    if (localStorage.getItem(NOTIFIED + event)) return;
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(NOTIFIED) && Number(localStorage.getItem(key)) < Date.now() - NOTIFIED_MS)
        localStorage.removeItem(key);
    }
    localStorage.setItem(NOTIFIED + event, String(Date.now()));
    if (!isSeen) sendNotification(title, options, onClick);
    return new Promise((done) => {
      setTimeout(done, STORED_MS);
    });
  });
}

function isNotice(message: unknown): message is Notice {
  return (
    typeof message === 'object' &&
    message !== null &&
    'id' in message &&
    typeof message.id === 'string' &&
    'title' in message &&
    typeof message.title === 'string' &&
    'body' in message &&
    typeof message.body === 'string' &&
    'path' in message &&
    typeof message.path === 'string' &&
    'tag' in message &&
    typeof message.tag === 'string' &&
    'parts' in message &&
    Array.isArray(message.parts) &&
    message.parts.every((part: unknown) => typeof part === 'string')
  );
}

export function notifyPage(message: unknown, streamUrl: string, current?: () => string) {
  if (!isNotice(message)) return;
  const { id, title, body, tag, path, parts } = message;
  const page = new URL(path, streamUrl);
  void notifyOnce(
    id,
    title,
    { body, tag },
    {
      isSeen:
        !document.hidden &&
        page.pathname === location.pathname &&
        !!current &&
        parts.includes(current()),
      onClick: () => {
        const hash = `#${encodeURIComponent(parts[0])}`;
        // The address of this page can have a query, and without it the browser would load the page again.
        if (page.pathname === location.pathname) location.hash = hash;
        else location.href = page.href + hash;
      },
    },
  );
}
