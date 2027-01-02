import { rootUrl } from '../shell/root.ts';
import { STREAM_LOCK, STREAM_PATH, notifyPage } from './notifications.ts';
import { playing } from './players.ts';
import { viewer } from './dialog.ts';

export type Status = 'connecting' | 'offline' | 'live' | 'reconnecting';
type Options = {
  channel?: string;
  current?: () => string;
  onOpen?: () => void;
  onLinks?: () => void;
  onMessage?: (message: unknown) => void;
  onStatus?: (status: Status) => void;
  onUpdate?: (available: boolean) => void;
  onWake?: (state: { online: boolean }) => void;
  isDirty?: () => boolean;
};

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

const isTyping = () =>
  document.activeElement?.matches('textarea:not(:read-only), input[type=text]:not(:read-only)') ??
  false;

/**
 * Shares one SSE connection per browser origin/token via BroadcastChannel + Web Locks (with a heartbeat fallback
 * over plain HTTP), opens a new one when the browser gave it up, tracks asset version for clean auto-reload vs sticky
 * update banner, exposes live/reconnecting/offline status, and triggers wake refreshes on visibilitychange, pageshow
 * (bfcache), and online. It notifies of the news of every tenant, and `current` gives the part of the page that the
 * user sees, as the hash names it.
 */
export function connectEvents({
  channel,
  current,
  onOpen,
  onLinks,
  onMessage,
  onStatus,
  onUpdate,
  onWake,
  isDirty,
}: Options) {
  const streamUrl = new URL(STREAM_PATH, rootUrl).href;
  const bcName = `agent-pages-sse:${STREAM_PATH}`;
  const tabId = Math.random().toString(36).slice(2);

  let status: Status = navigator.onLine ? 'connecting' : 'offline';
  let initialAssets: string | null = null;
  let latestAssets: string | null = null;
  let updateShown = false;
  let openedOnce = false;
  let isLeader = false;
  let unloading = false;
  let es: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryMs = FIRST_RETRY_MS;
  let releaseLock: (() => void) | null = null;
  let lockRequested = false;
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  let leaderSeenAt = 0;
  let electionTimer: ReturnType<typeof setTimeout> | undefined;
  let syncFallback: ReturnType<typeof setTimeout> | undefined;
  let staleCheck: ReturnType<typeof setTimeout> | undefined;
  let isPicking = false;

  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(bcName) : null;

  function setStatus(next: Status) {
    if (status === next) return;
    status = next;
    onStatus?.(status);
  }

  function emitOpen() {
    openedOnce = true;
    clearTimeout(syncFallback);
    onOpen?.();
  }

  function receive(to: string, message: unknown) {
    if (to === channel) onMessage?.(message);
    if (to === 'notice') notifyPage(message, streamUrl, current);
  }

  function handleHello(assets: string) {
    if (!assets) return;
    latestAssets = assets;
    if (initialAssets === null) {
      initialAssets = assets;
      return;
    }
    // Once the page offers the update, the reload is the user's: it would come while he reads, or while the server is away.
    if (assets === initialAssets || updateShown) return;
    if (!isDirty?.() && !isTyping() && !isPicking && !playing().length && !viewer) {
      location.reload();
    } else {
      updateShown = true;
      onUpdate?.(true);
    }
  }

  function openSource() {
    if (es || unloading) return;
    const source = new EventSource(streamUrl);
    es = source;
    source.addEventListener('open', () => {
      if (es !== source || unloading) return;
      retryMs = FIRST_RETRY_MS;
      setStatus('live');
      bc?.postMessage({ type: 'open', from: tabId, assets: latestAssets });
      emitOpen();
    });
    source.addEventListener('hello', (e) => {
      if (es !== source || unloading) return;
      try {
        const { assets } = JSON.parse(e.data);
        bc?.postMessage({ type: 'hello', from: tabId, assets });
        handleHello(assets);
      } catch {}
    });
    source.addEventListener('links', () => {
      if (es !== source || unloading) return;
      bc?.postMessage({ type: 'links', from: tabId });
      onLinks?.();
    });
    source.addEventListener('update', (e) => {
      if (es !== source || unloading) return;
      try {
        const { channel: ch, message } = JSON.parse(e.data);
        bc?.postMessage({ type: 'update', from: tabId, channel: ch, message });
        receive(ch, message);
      } catch {}
    });
    source.addEventListener('error', () => {
      if (es !== source || unloading) return;
      const next = navigator.onLine ? 'reconnecting' : 'offline';
      setStatus(next);
      bc?.postMessage({ type: 'status', from: tabId, status: next });
      // A browser asks again after a lost connection, but not after an answer that is no stream, as a proxy gives.
      if (source.readyState !== EventSource.CLOSED) return;
      clearTimeout(retry);
      retry = setTimeout(reopenSource, retryMs);
      retryMs = Math.min(2 * retryMs, MAX_RETRY_MS);
    });
  }

  function reopenSource() {
    if (!isLeader || es?.readyState !== EventSource.CLOSED) return;
    clearTimeout(retry);
    es = null;
    openSource();
  }

  function stepDown() {
    clearTimeout(retry);
    if (es) {
      es.close();
      es = null;
    }
    clearInterval(heartbeat);
    heartbeat = undefined;
    isLeader = false;
  }

  function closeSource() {
    const wasLeader = isLeader;
    stepDown();
    if (wasLeader) bc?.postMessage({ type: 'bye', from: tabId });
    if (releaseLock) {
      const done = releaseLock;
      releaseLock = null;
      done();
    }
  }

  function startStaleCheck() {
    if (!bc || typeof navigator.locks?.request === 'function' || staleCheck) return;
    staleCheck = setInterval(() => {
      if (!unloading && !isLeader && Date.now() - leaderSeenAt > 6_000) startElection();
    }, 3_000);
  }

  function startElection() {
    if (unloading) return;
    // A stream can take many seconds to open. It calls onOpen again then, which gets what changed in between.
    syncFallback = setTimeout(() => {
      if (!openedOnce && !unloading) emitOpen();
    }, 150);
    if (!bc) {
      isLeader = true;
      openSource();
      return;
    }
    if (typeof navigator.locks?.request === 'function') {
      if (!lockRequested) {
        lockRequested = true;
        navigator.locks
          .request(
            STREAM_LOCK,
            () =>
              new Promise<void>((resolve) => {
                if (unloading) return resolve();
                releaseLock = resolve;
                isLeader = true;
                openSource();
              }),
          )
          .catch(() => {
            if (!unloading && !es) {
              isLeader = true;
              openSource();
            }
          })
          .finally(() => {
            lockRequested = false;
          });
      }
      bc.postMessage({ type: 'sync', from: tabId });
      return;
    }
    // Plain HTTP fallback without Web Locks: probe with jitter, then claim leadership if no leader responds.
    bc.postMessage({ type: 'sync', from: tabId });
    clearTimeout(electionTimer);
    const delay = 160 + Math.floor(Math.random() * 200);
    electionTimer = setTimeout(() => {
      if (unloading || isLeader) return;
      if (Date.now() - leaderSeenAt > delay - 10) {
        isLeader = true;
        openSource();
        heartbeat = setInterval(() => {
          if (isLeader) bc.postMessage({ type: 'ping', from: tabId, status, assets: latestAssets });
        }, 2_000);
      }
    }, delay);
  }

  if (bc) {
    bc.addEventListener('message', ({ data }) => {
      if (!data || data.from === tabId || unloading) return;
      if (data.type === 'wake') return reopenSource();
      if (data.type === 'sync') {
        if (isLeader)
          bc.postMessage({ type: 'sync-reply', from: tabId, status, assets: latestAssets });
        return;
      }
      // Deterministic tie-breaker for plain-HTTP split-brain: higher tabId yields to lower tabId without broadcasting bye.
      if (
        typeof navigator.locks?.request !== 'function' &&
        isLeader &&
        (data.type === 'ping' || data.type === 'sync-reply' || data.type === 'open') &&
        data.from < tabId
      ) {
        stepDown();
      }
      if (data.type === 'sync-reply' || data.type === 'ping') {
        leaderSeenAt = Date.now();
        if (data.assets) handleHello(data.assets);
        if (data.status && data.status !== 'connecting') setStatus(data.status);
        if (data.type === 'sync-reply' && !openedOnce) emitOpen();
        return;
      }
      if (data.type === 'open') {
        leaderSeenAt = Date.now();
        if (data.assets) handleHello(data.assets);
        setStatus('live');
        emitOpen();
        return;
      }
      if (data.type === 'hello') {
        leaderSeenAt = Date.now();
        handleHello(data.assets);
        return;
      }
      if (data.type === 'links') {
        leaderSeenAt = Date.now();
        onLinks?.();
        return;
      }
      if (data.type === 'update') {
        leaderSeenAt = Date.now();
        receive(data.channel, data.message);
        return;
      }
      if (data.type === 'status') {
        leaderSeenAt = Date.now();
        setStatus(data.status);
        return;
      }
      if (data.type === 'bye' && typeof navigator.locks?.request !== 'function') {
        leaderSeenAt = 0;
        startElection();
      }
    });
  }

  // Fallback takeover if a plain-HTTP leader crashes without firing pagehide.
  startStaleCheck();

  for (const [type, isOpen] of [
    ['click', true],
    ['change', false],
    ['cancel', false],
  ] as const) {
    document.addEventListener(
      type,
      (e) => {
        if (e.target instanceof Element && e.target.matches('input[type=file]')) isPicking = isOpen;
      },
      true,
    );
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || unloading) return;
    reopenSource();
    bc?.postMessage({ type: 'wake', from: tabId });
    onWake?.({ online: false });
  });
  addEventListener('pageshow', (e) => {
    if (e.persisted) {
      unloading = false;
      startStaleCheck();
      startElection();
      onWake?.({ online: false });
    }
  });
  addEventListener('online', () => {
    if (unloading) return;
    if (status === 'offline') setStatus('reconnecting');
    reopenSource();
    onWake?.({ online: true });
  });
  addEventListener('offline', () => {
    if (unloading) return;
    setStatus('offline');
    if (isLeader) bc?.postMessage({ type: 'status', from: tabId, status: 'offline' });
  });
  addEventListener('pagehide', () => {
    unloading = true;
    clearTimeout(electionTimer);
    clearTimeout(syncFallback);
    clearInterval(staleCheck);
    staleCheck = undefined;
    closeSource();
  });

  if (!navigator.onLine) onStatus?.('offline');
  startElection();

  return {
    status: () => status,
    close() {
      unloading = true;
      clearTimeout(electionTimer);
      clearTimeout(syncFallback);
      clearInterval(staleCheck);
      staleCheck = undefined;
      closeSource();
      bc?.close();
    },
  };
}
