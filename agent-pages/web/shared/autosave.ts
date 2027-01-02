import type { Link } from '../../server.ts';
import { lostConnection } from '../../answer.mjs';
import { ANSWER_MS, beacon, follow } from './requests.ts';
import { failedLine } from './failures.tsx';
import type { ReactNode } from 'react';

type Options<T extends object> = {
  link: () => Link;
  body: () => T;
  show: (line: ReactNode) => void;
  confirmed?: (sent: T & { save: number }, reply: unknown) => void;
  failed?: (error: Error & { status?: number; data?: unknown }) => void;
  blocked?: () => boolean;
  retry?: boolean;
};

const RETRY_BACKOFF = [1_000, 2_000, 4_000, 5_000];
const LONGEST_UNSAVED_MS = 3_000;
let changes = 0;

/**
 * Saves a Draft after a pause, and while no pause comes every few seconds, one request at a time, so a submit can wait
 * for the last one.
 * With `retry` it tries again by itself with backoff when the connection was lost. That is safe only where the server
 * refuses a save that would replace a newer one.
 * `link` and `body` are read when a save starts, `show` gets each line that says how the save went, as text or an element,
 * `confirmed` the body the server has taken and its reply, and `failed` the error of a save.
 * While `blocked` says that the user must first choose between this input and a newer answer, a reply settles nothing.
 * Each change has a number, and a save sent again keeps it, so the server can ignore one that it took or that is too old.
 */
export function autosave<T extends object>({
  link,
  body,
  show,
  confirmed = () => {},
  failed = () => {},
  blocked = () => false,
  retry = false,
}: Options<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let longest: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let number = 0;
  // The body of the save that is on its way.
  let saving: (T & { save: number }) | null = null;
  let outdated: (T & { save: number }) | null = null;
  let lost = false;
  let retrying = false;
  let failure: 'retrying' | 'refused' | null = null;
  let attempts = 0;
  let line: ReactNode = '';
  let savedQuietly = false;
  let queue = Promise.resolve();
  const say = (text: ReactNode) => {
    line = text;
    show(text);
  };
  const numbered = () => ({ ...body(), save: number });
  function stopTimers() {
    clearTimeout(timer);
    clearTimeout(longest);
    timer = longest = undefined;
  }
  function save() {
    stopTimers();
    retrying = false;
    return send();
  }
  function send() {
    queue = queue.then(async () => {
      if (!dirty) {
        if (savedQuietly) say('Saved');
        savedQuietly = false;
        return;
      }
      dirty = false;
      const sent = (saving = numbered());
      // A screen reader would read the line again at each try, and every few seconds while he types.
      if (!lost && timer === undefined) say('Saving…');
      try {
        const reply = await follow(link(), sent, AbortSignal.timeout(ANSWER_MS));
        const isCancelled = saving === null;
        saving = null;
        lost = false;
        failure = null;
        attempts = 0;
        if (blocked() || sent === outdated) {
          dirty ||= !isCancelled;
          say('');
          return;
        }
        confirmed(sent, reply);
        // While he types, the pause that ends it says so.
        savedQuietly = timer !== undefined;
        say(savedQuietly || dirty ? '' : 'Saved');
      } catch (cause) {
        const err = cause instanceof Error ? cause : new Error(String(cause));
        // A draft that was cancelled on the way stays so.
        dirty ||= saving !== null;
        saving = null;
        if (!dirty) return;
        lost = retry && lostConnection(err);
        failure = lost ? 'retrying' : 'refused';
        if (lost) {
          stopTimers();
          retrying = true;
          timer = setTimeout(save, RETRY_BACKOFF[Math.min(attempts++, RETRY_BACKOFF.length - 1)]);
        }
        say(
          lost
            ? failedLine(`Not saved yet: ${err.message}. Trying again…`, true)
            : failedLine(`Not saved: ${err.message}`),
        );
        failed(err);
      }
    });
    return queue;
  }
  return {
    save,
    pending: () => dirty,
    /** Whether the server may lack the input. Unlike `pending`, it stays true while a save is on its way. */
    unsaved: () => dirty || saving !== null,
    /** How the last save failed, while none has succeeded since and it was not cancelled: 'retrying', 'refused' or null. */
    failing: () => failure,
    changed(delay: number) {
      dirty = true;
      number = ++changes;
      retrying = false;
      attempts = 0;
      if (line === 'Saved') say('');
      clearTimeout(timer);
      timer = setTimeout(save, delay);
      longest ??= setTimeout(() => {
        longest = undefined;
        void send();
      }, LONGEST_UNSAVED_MS);
    },
    /**
     * Call it when the user chooses between this input and a newer answer. The reply to a save that is on its way tells
     * of the time before that answer, so it must not settle his choice.
     */
    outdate() {
      outdated = saving ?? outdated;
    },
    pause() {
      lost = false;
      attempts = 0;
      if (retrying) {
        retrying = false;
        stopTimers();
      }
    },
    cancel() {
      dirty = false;
      saving = null;
      lost = false;
      retrying = false;
      failure = null;
      attempts = 0;
      savedQuietly = false;
      stopTimers();
    },
    /** Sends a save that is on its way once more, because it may not leave the browser any more. */
    beacon() {
      if (dirty || saving) beacon(link(), dirty ? numbered() : saving);
    },
  };
}
