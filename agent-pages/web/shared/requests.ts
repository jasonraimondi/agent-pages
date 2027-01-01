import type { Link } from '../../server.ts';
export const ANSWER_MS = 15_000;

/**
 * The `status` of an error is the one the server sent, or 0 when no answer came. Only a plain load has a time limit:
 * a Submit that is cut off may have arrived, and a large file can take long.
 */
export async function request(
  href: string,
  init: RequestInit = { signal: AbortSignal.timeout(ANSWER_MS) },
): Promise<unknown> {
  const noAnswer = () => {
    // Safari does not pass on the reason of the signal, and each browser has its own words for a lost connection.
    const { name, message } = init.signal?.aborted
      ? init.signal.reason
      : { message: 'no connection' };
    throw Object.assign(
      new Error(name === 'TimeoutError' ? 'the server did not answer' : message),
      { status: 0 },
    );
  };
  const res = await fetch(href, init).catch(noAnswer);
  const text = await res.text().catch(noAnswer);
  if (!res.ok) {
    let data: unknown;
    if (res.headers.get('content-type')?.includes('application/json')) {
      try {
        data = JSON.parse(text);
      } catch {}
    }
    const error = data && typeof data === 'object' && 'error' in data && data.error;
    throw Object.assign(
      // oxlint-disable-next-line typescript/no-base-to-string -- Preserve the error text for non-string replies too.
      new Error((error ? String(error) : '') || text.trim() || `the server answered ${res.status}`),
      { status: res.status, ...(data ? { data } : {}) },
    );
  }
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('the answer of the server cannot be read'), { status: 0 });
  }
}

/** Does what a link from the server allows. The server leaves out a link that is not allowed now. */
export const follow = (link: Link, body?: unknown, signal?: AbortSignal) =>
  request(link.href, {
    signal,
    method: link.method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

/** A name that no other page has, and no other request of this one. `crypto.randomUUID` is missing on plain HTTP, which a phone uses. */
export const newKey = () =>
  [...crypto.getRandomValues(new Uint32Array(4))].map((n) => n.toString(36)).join('-');

export const beacon = (link: Link, body: unknown) =>
  navigator.sendBeacon(link.href, new Blob([JSON.stringify(body)], { type: 'application/json' }));

const RETRY_MS = 3_000;
/**
 * Returns a function that takes the milliseconds after which to call `ask`, or nothing to stop.
 * A hidden tab does not ask until the user looks at it.
 */
export function askLater(ask: () => Promise<unknown>) {
  let delay: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isDue = false;
  function plan(next?: number) {
    // An older answer that comes before the page has asked knows nothing of the news, so it must not put that off.
    if (isDue) return;
    isDue = next === 0;
    delay = next;
    clearTimeout(timer);
    if (delay !== undefined) timer = setTimeout(run, delay);
  }
  function run() {
    if (document.hidden) return;
    isDue = false;
    ask().catch(() => plan(RETRY_MS));
  }
  document.addEventListener('visibilitychange', () => {
    if (delay !== undefined) run();
  });
  return plan;
}
