import type { Link } from '../../server.ts';
import { follow, newKey } from '../shared/requests.ts';
import { failure, isObject, isPending, type storage } from './conversation-storage.ts';
import type { Post, BriefView, PendingMessage } from './conversation-types.ts';

const RETRY_MS = [1_000, 2_000, 4_000, 5_000];

type Options = {
  store: ReturnType<typeof storage>;
  linkOf: () => Link | undefined;
  draw: () => void;
  load: () => Promise<unknown>;
  sent: (id: string, canMove: boolean) => boolean;
};

export function createOutbox({ store: { save, saved }, linkOf, draw, load, sent }: Options) {
  let outbox: PendingMessage[] = saved('outbox', isPending)
    .map(([, message]) => ({ ...message, failed: undefined, old: true }))
    .sort((a, b) => a.at - b.at);
  // Requests that arrived while the user was somewhere else on the page.
  let landed: string[] = [];
  let sending = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;

  async function flush() {
    clearTimeout(retry);
    if (sending) return;
    sending = true;
    try {
      for (;;) {
        const message = outbox.find((m) => !m.refused && !m.taken);
        const link = linkOf();
        if (!message || !link) return;
        const { key, workstream, mode, text, attachments, ticket, size, place } = message;
        let id: string;
        try {
          const reply = await follow(link, {
            key,
            workstream,
            mode,
            text,
            attachments,
            ticket,
            size,
            place,
          });
          if (!isObject(reply) || typeof reply.workstream !== 'string')
            throw new Error('the answer of the server cannot be read');
          id = reply.workstream;
        } catch (error) {
          const err = failure(error);
          if (err.status !== undefined && err.status >= 400 && err.status < 500) {
            message.refused = err.message;
            save('outbox', key, message);
            draw();
            continue;
          }
          message.failed = err.message;
          retry = setTimeout(flush, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
          draw();
          return;
        }
        const first = !message.failed && !message.old;
        tries = 0;
        // It stays on the page until a view holds it.
        message.taken = true;
        save('outbox', key, null);
        await load();
        if (
          mode !== 'ask' &&
          (workstream === null || key.startsWith('start-')) &&
          !sent(id, first && workstream === null && !ticket)
        ) {
          landed = [...new Set([...landed, id])];
          draw();
          if (document.activeElement === document.body)
            document.querySelector<HTMLAnchorElement>('.landed a')?.focus({ preventScroll: true });
        }
      }
    } finally {
      sending = false;
    }
  }
  function drop(key: string) {
    outbox = outbox.filter((m) => m.key !== key);
    save('outbox', key, null);
  }
  function post({
    workstream,
    mode,
    text,
    attachments,
    ticket,
    size,
    place,
    key = newKey(),
  }: Post) {
    outbox = outbox.filter((m) => m.key !== key || !m.refused);
    if (outbox.some((m) => m.key === key)) return;
    const message = {
      key,
      workstream,
      mode,
      text,
      attachments,
      ticket,
      size,
      place,
      at: Date.now(),
    };
    outbox.push(message);
    save('outbox', key, message);
    draw();
    void flush();
  }

  function followView(view: BriefView) {
    for (const message of outbox) {
      if (message.workstream !== null)
        message.workstream = view.folded?.[message.workstream] ?? message.workstream;
    }
    const arrived = new Set(
      [
        ...[...view.workstreams, ...(view.offBrief ?? [])].flatMap(
          (ws) => ws.conversation?.lines ?? [],
        ),
        ...(view.saved ?? []),
        ...(view.questions ?? []).flatMap(({ lines }) => lines),
      ]
        .map((line) => line.key)
        .filter(Boolean),
    );
    const ideas = new Set((view.saved ?? []).map((idea) => idea.workstream));
    // A refused request for a ticket shows on its idea alone.
    for (const { key, taken, size, refused, workstream } of outbox) {
      if (
        taken ||
        arrived.has(key) ||
        (size && refused && (workstream === null || !ideas.has(workstream)))
      )
        drop(key);
    }
  }

  return {
    messages: () => outbox,
    landed(this: void, current?: string | null) {
      landed = landed.filter((id) => id !== current);
      return landed;
    },
    clear: () => {
      outbox = [];
    },
    flush,
    drop,
    post,
    followView,
  };
}
