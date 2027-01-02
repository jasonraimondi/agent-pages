// Starts work on a thread of the list, or links it to a card that there is. No text of the thread goes along.
import type { ReactNode } from 'react';
import { ANSWER_MS, follow, newKey } from '../shared/requests.ts';
import { fieldId } from './StartForm.view.tsx';
import { problemOf } from './StartForm.tsx';
import { keep, NEW_MODES, readDrafts, type Draft } from './start-drafts.ts';
import { LeftView, ThreadWorkView } from './ThreadWork.view.tsx';
import { isRecord, type InboxView } from './view-data.ts';

const RETRY_MS = 3_000;

/** `getView` gives the last view, `draw` draws the page, and `load` asks for a new view. */
export function starts({
  getView,
  draw,
  load,
}: {
  getView: () => InboxView | null;
  draw: () => void;
  load: () => void;
}) {
  // One for each open form, by the id of its thread. `sent` is what the server may have, until it answers.
  const drafts = readDrafts();
  const enabled = () => {
    const view = getView();
    return view?.on ? view : null;
  };
  const repositories = () => enabled()?.repositories ?? [];

  function change(id: string, values: Partial<Draft>) {
    const draft = drafts.get(id);
    if (!draft) return;
    Object.assign(draft, { error: '' }, values);
    keep(id, draft);
    draw();
  }
  function open(id: string) {
    drafts.set(id, {
      repository: repositories().find(({ isHere }) => isHere)?.key ?? '',
      card: '',
      mode: NEW_MODES[0],
      text: '',
    });
    draw();
    document.getElementById(fieldId(id, 'repository'))?.focus();
  }
  function close(id: string) {
    clearTimeout(drafts.get(id)?.retry);
    drafts.delete(id);
    keep(id);
    draw();
    document.getElementById(fieldId(id, 'open'))?.focus({ preventScroll: true });
  }

  /** Sends until the server answers. The key keeps a second try from being a second message. */
  async function flush(id: string, isFirst = false) {
    const draft = drafts.get(id);
    if (!draft?.sent || draft.isSending) return;
    draft.isSending = true;
    draw();
    try {
      const start = enabled()?.links.start;
      if (!start) throw new Error('this page cannot send it now');
      const answer = await follow(start, draft.sent, AbortSignal.timeout(ANSWER_MS));
      if (!isRecord(answer) || typeof answer.href !== 'string')
        throw new Error('the answer of the server cannot be read');
      drafts.delete(id);
      keep(id);
      if (isFirst && !document.hidden) return location.assign(answer.href);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = isRecord(err) && typeof err.status === 'number' ? err.status : 0;
      if (status >= 400 && status < 500)
        Object.assign(draft, { sent: undefined, late: '', error: `Not sent: ${message}.` });
      else {
        draft.late = `Not sent yet: ${message}. Trying again…`;
        draft.retry = setTimeout(flush, RETRY_MS, id);
      }
      keep(id, draft);
    } finally {
      draft.isSending = false;
      draw();
    }
    load();
  }

  function send(id: string) {
    const draft = drafts.get(id);
    if (!draft) return;
    const { repository, card, mode, text, sent } = draft;
    const { ref, links = {} } = enabled()?.work?.[id] ?? {};
    if (sent || !links.start || problemOf(draft, repositories())) return;
    const words = text.trim()
      ? text
      : card
        ? 'This Slack thread belongs to this work. Read it and tell me what it changes.'
        : 'Work on this Slack thread';
    change(id, {
      sent: { key: newKey(), thread: ref, repository, card: card || undefined, mode, text: words },
    });
    void flush(id, true);
  }

  /** The card that works on a thread, the way to start or link it, and the form. `children` stand beside the button. */
  function ThreadWork({ id, from, children }: { id: string; from: string; children?: ReactNode }) {
    const { card, links = {} } = enabled()?.work?.[id] ?? {};
    const isFree = Boolean(links.start);
    const label = !card
      ? ''
      : !card.isOpen
        ? 'Earlier work'
        : card.isOld
          ? 'In an older brief'
          : isFree
            ? 'An earlier message is in work'
            : 'In work';
    const draft = drafts.get(id);
    const form = draft
      ? {
          id,
          draft,
          isFree,
          isInWork: card?.isOpen,
          repositories: repositories(),
          onChange: (values: Partial<Draft>) => change(id, values),
          onClose: () => close(id),
          onSubmit: () => send(id),
        }
      : null;
    return (
      <ThreadWorkView
        id={id}
        from={from}
        card={card}
        label={label}
        canOpen={isFree && !draft}
        onOpen={() => open(id)}
        form={form}
        children={children}
      />
    );
  }

  /** What he typed for threads that the list does not have now. */
  function Left() {
    const known = new Set(enabled()?.seen?.threads.map(({ id }) => id));
    const left = [...drafts].filter(
      ([id, { text, sent }]) => !known.has(id) && (text.trim() || sent),
    );
    return <LeftView left={left} onClose={close} />;
  }

  return {
    ThreadWork,
    Left,
    /** Goes on with what an earlier visit sent without an answer. */
    resume() {
      for (const [id, { sent, late }] of drafts) if (sent && !late) void flush(id);
    },
    has: (id: string) => drafts.has(id),
    isBusy: () => [...drafts.values()].some(({ sent }) => sent),
  };
}
