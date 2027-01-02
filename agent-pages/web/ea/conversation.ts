import { insertMarker, uploadAttachment } from '../shared/uploads.ts';
import { createOutbox } from './conversation-outbox.ts';
import { failure, isAttachment, isTyped, storage } from './conversation-storage.ts';
import {
  ASK,
  fieldId,
  isOnTop,
  LONG_MS,
  modesFor,
  NEW,
  TICKET,
  ticketIn,
  WISHES,
  duration,
  type AskedQuestion,
  type BriefView,
  type ComposerDraft,
  type PendingMessage,
  type ShownLine,
  type Work,
} from './conversation-types.ts';
import { Conversation, Steer, NewRequest, TicketStart, DraftUpdate } from './ConversationParts.tsx';
import { Questions } from './Questions.tsx';
import { Saved } from './Saved.tsx';

type Options = {
  desk: string;
  getView: () => BriefView | null | undefined;
  draw: () => void;
  load: () => Promise<unknown>;
  sent: (id: string, canMove: boolean) => boolean;
  showTickets: () => void;
  goTo: (id: string) => void;
  goToConversation: (id: string) => void;
};

function conversationState({
  desk,
  getView,
  draw,
  load,
  sent,
  showTickets,
  goTo,
  goToConversation,
}: Options) {
  const composers = new Map<string, ComposerDraft>();
  // The workstream whose earlier lines the user asked for.
  let expanded: string | null = null;
  // Where the ticket of each saved idea goes and what it says, where he changed that.
  const picks = new Map<string, string>();
  let uploads = 0;
  // How far the clock of this device is ahead of the server's.
  let skew = 0;

  const store = storage(desk);
  const { save, saved, move } = store;
  const blank = (id: string): ComposerDraft => ({
    text: '',
    mode: modesFor(id)[0],
    attachments: [],
    open: false,
    error: '',
    lacksFile: false,
    uploading: 0,
    name: '',
  });
  for (const [id, typed] of saved('typed', isTyped))
    composers.set(id, { ...blank(id), ...typed, open: true });
  // The last line of each answered question that was on the screen, and the questions that stay open until he leaves the page.
  const read = new Map(saved('read', (value) => typeof value === 'string'));
  const justRead = new Set<string>();

  function composer(id: string) {
    const own = composers.get(id) ?? blank(id);
    composers.set(id, own);
    return own;
  }
  function keep(id: string) {
    const own = composer(id);
    own.name = getView()?.workstreams.find((ws) => ws.id === id)?.name ?? own.name;
    const { text, mode, attachments, name, about } = own;
    save('typed', id, text.trim() ? { text, mode, attachments, name, about } : null);
  }
  function change(id: string, values: Partial<ComposerDraft>) {
    Object.assign(composer(id), { error: '', lacksFile: false }, values);
    keep(id);
    draw();
  }

  const now = () => Date.now() - skew;
  const linkOf = () => getView()?.links.message;
  const box = createOutbox({ store, linkOf, draw, load, sent });
  const { flush, post, drop } = box;
  const ticketWishes = () =>
    (getView()?.ticketPlaces ?? []).flatMap((place) =>
      WISHES[place].map((wish) => ({ ...wish, place, value: `${place}/${wish.size}` })),
    );

  /** The card that he picked for his question, unless it is gone. */
  const aboutOf = (id: string) =>
    getView()?.workstreams.find((ws) => ws.id === composer(id).about)?.id;

  function send(id: string) {
    const { text: typed, mode, attachments, uploading } = composer(id);
    const ticket = ticketIn(id);
    const text = ticket && !typed.trim() ? `Work on ${ticket}` : typed;
    const max = getView()?.maxMessage ?? Infinity;
    if (uploading) return change(id, { error: 'A file is still uploading.' });
    if (!text.trim()) return change(id, { error: 'Write a message first.' });
    if (text.length > max)
      return change(id, {
        error: `This is ${(text.length - max).toLocaleString()} characters too long.`,
      });
    // A mode counts for one message, so that no later one starts a build by accident.
    const isNew = isOnTop(id) || Boolean(ticket);
    const about = aboutOf(id);
    change(id, {
      text: '',
      mode: blank(id).mode,
      attachments: [],
      open: !isNew,
      about: undefined,
    });
    if (isNew) close(id);
    post({
      workstream: isNew ? (about ?? null) : id,
      ticket,
      mode,
      text,
      attachments: attachments.filter((a) => text.includes(a.marker)),
    });
    if (about) goToConversation(about);
  }

  async function upload(id: string, file: File) {
    const link = getView()?.links.attach;
    if (!link) return;
    const own = composer(id);
    own.uploading += 1;
    uploads += 1;
    Object.assign(own, { error: '', lacksFile: false });
    draw();
    try {
      const query = new URLSearchParams({ message: '1', name: file.name || 'pasted' });
      const attachment = await uploadAttachment(link, query, file);
      if (!isAttachment(attachment)) throw new Error('the answer of the server cannot be read');
      const field = document.getElementById(fieldId(id));
      const text =
        field instanceof HTMLTextAreaElement
          ? insertMarker(field, attachment.marker)
          : `${own.text} ${attachment.marker} `.trimStart();
      own.uploading -= 1;
      change(id, {
        text,
        attachments: [...own.attachments, attachment],
        error: own.error,
        lacksFile: own.lacksFile,
      });
    } catch (err) {
      own.uploading -= 1;
      Object.assign(own, {
        error: `Upload failed (${file.name || 'file'}): ${failure(err).message}`,
        lacksFile: true,
      });
      draw();
    } finally {
      uploads -= 1;
    }
  }

  /** Closes a composer and puts the focus on the button that opens it. */
  function close(id: string) {
    change(id, { open: false });
    document.getElementById(`${fieldId(id)}/open`)?.focus({ preventScroll: true });
  }

  /** Takes what was typed for a ticket along to the workstream that it is in already. */
  function goOn(id: string, ws: Work) {
    const { text } = composer(id);
    const { text: there } = composer(ws.id);
    change(id, blank(id));
    change(ws.id, { text: [there, text].filter((t) => t.trim()).join('\n\n'), open: true });
    goTo(ws.id);
  }

  function stateText({ state, since }: Pick<ShownLine, 'state' | 'since'>) {
    if (state === 'acted') return 'Acted on';
    const waited = now() - (since ?? NaN);
    if (waited < LONG_MS) return state === 'sent' ? 'Sent' : 'Received';
    return state === 'sent'
      ? `Sent, not received for ${duration(waited)}`
      : `Received ${duration(waited)} ago, no action yet`;
  }
  const isLate = ({ state, since }: Pick<ShownLine, 'state' | 'since'>) =>
    (state === 'sent' || state === 'received') && now() - (since ?? NaN) >= LONG_MS;

  function focusField(id: string) {
    const field = document.getElementById(fieldId(id));
    field?.scrollIntoView({ block: 'center', behavior: 'instant' });
    field?.focus({ preventScroll: true });
  }
  function open(id: string) {
    composer(id).open = true;
    draw();
    focusField(id);
  }

  function edit({ key, text, mode, attachments, workstream, ticket }: PendingMessage) {
    const id = ticket ? TICKET + ticket : mode === 'ask' ? ASK : (workstream ?? NEW);
    if (ticket) showTickets();
    const own = composer(id);
    drop(key);
    change(id, {
      text: own.text.trim() ? `${text}\n\n${own.text}` : text,
      mode,
      attachments: [...attachments, ...own.attachments],
      open: true,
      ...(id === ASK && { about: workstream ?? undefined }),
    });
    document.getElementById(fieldId(id))?.focus();
  }

  function again(message: PendingMessage) {
    message.refused = undefined;
    void flush();
    draw();
  }

  return {
    getView,
    linkOf,
    composer,
    aboutOf,
    change,
    send,
    upload,
    close,
    goOn,
    open,
    edit,
    again,
    post,
    isLate,
    messages: box.messages,
    landed: box.landed,
    ticketWishes,
    /** What is on its way from a composer on top or to a workstream. */
    pendingOf: (id: string) =>
      box
        .messages()
        .filter((m) => !m.size && (m.workstream ?? (m.mode === 'ask' ? ASK : NEW)) === id),
    isRead: ({ id, isAnswered, lines }: AskedQuestion) =>
      isAnswered && !justRead.has(id) && read.get(id) === lines.at(-1)?.id,
    markRead({ id, lines }: AskedQuestion) {
      const last = lines.at(-1)?.id;
      if (last === undefined || read.get(id) === last) return;
      read.set(id, last);
      justRead.add(id);
      save('read', id, last);
    },
    /** Folds the answers that he read, once he does not look. */
    foldRead(this: void) {
      if (!justRead.size) return;
      justRead.clear();
      draw();
    },
    expand(id: string) {
      expanded = id;
      void load();
    },
    pickOf: (id: string) => picks.get(id),
    pick(id: string, value: string) {
      picks.set(id, value);
      draw();
    },
    /** The numbers of the tickets whose form is open. */
    openTickets: () => [...composers].flatMap(([id, own]) => (own.open && ticketIn(id)) || []),
    /** What the page asks the server for: the whole of the conversation that the user opened, and the end of the others. */
    query: () => (expanded ? `?${new URLSearchParams({ all: expanded })}` : ''),
    /** Follows a new view. What the user typed moves with a conversation that goes on in another workstream. */
    follow(this: void, view: BriefView) {
      skew = Date.now() - (view.now ?? Date.now());
      const asking = composers.get(ASK);
      if (asking?.about) asking.about = view.folded?.[asking.about] ?? asking.about;
      for (const [from, to] of Object.entries(view.folded ?? {})) {
        const typed = composers.get(from);
        composers.delete(from);
        save('typed', from, null);
        if (!typed?.text.trim()) continue;
        const own = composer(to);
        // The text he may be typing now comes first, so its caret stays right.
        own.text = own.text.trim() ? `${typed.text}\n\n${own.text}` : typed.text;
        own.attachments = [...own.attachments, ...typed.attachments];
        own.mode = typed.mode;
        own.open = true;
        keep(to);
      }
      box.followView(view);
    },
    /** Workstreams that are gone from the view while a message to them is typed or on its way. */
    orphans(this: void, ids: Set<string>) {
      const wanted = new Map<string, string | undefined>([
        ...[...composers]
          .filter(([id, own]) => !isOnTop(id) && !ticketIn(id) && own.text.trim())
          .map(([id, own]) => [id, own.name] satisfies [string, string]),
        ...box
          .messages()
          .flatMap(({ workstream, size, key }) =>
            workstream !== null && !size && !key.startsWith('start-')
              ? [
                  [workstream, composers.get(workstream)?.name] satisfies [
                    string,
                    string | undefined,
                  ],
                ]
              : [],
          ),
      ]);
      return [...wanted]
        .filter(([id]) => !ids.has(id))
        .map(([id, name]) => ({ id, name: name || id }));
    },
    /** Takes what was typed and not yet sent along to the desk that the first message made. */
    moveTo(this: void, id: string) {
      move(id);
      box.clear();
    },
    /** The composers that hold a text which was not sent, by the id of their workstream. */
    typed: () =>
      [...composers].filter(([id, own]) => !ticketIn(id) && own.text.trim()).map(([id]) => id),
    late: (ws: Work) => ws.conversation?.lines.find(isLate),
    stateText,
    flush,
    /** Whether a reload would lose something, or take the caret out of a message. */
    busy: () =>
      box.messages().length > 0 ||
      uploads > 0 ||
      [...composers].some(([id, own]) => {
        const field = document.getElementById(fieldId(id));
        return Boolean(
          field && (own.lacksFile || (own.text.trim() && document.activeElement === field)),
        );
      }),
    unsent: () => box.messages().length > 0,
  };
}

export type Talk = ReturnType<typeof conversationState>;

/**
 * `desk` names the desk in the storage of the browser. `getView` gives the last view, `draw` draws the page, `load` asks
 * for a new view, and `sent` runs with the workstream of a new request that the server took, and whether it took it at
 * the first try. It returns whether the user is on his way to it. `showTickets` opens the list of the tickets, and
 * `goTo` leads to the message field of a workstream, and `goToConversation` to the last line there.
 */
export function conversations(options: Options) {
  const state = conversationState(options);
  return {
    fieldId,
    openTickets: state.openTickets,
    query: state.query,
    follow: state.follow,
    orphans: state.orphans,
    moveTo: state.moveTo,
    typed: state.typed,
    goTo: state.open,
    late: state.late,
    stateText: state.stateText,
    flush: state.flush,
    busy: state.busy,
    unsent: state.unsent,
    foldRead: state.foldRead,
    Conversation: Conversation.bind(null, state),
    Steer: Steer.bind(null, state),
    NewRequest: NewRequest.bind(null, state),
    Questions: Questions.bind(null, state),
    Saved: Saved.bind(null, state),
    TicketStart: TicketStart.bind(null, state),
    DraftUpdate: DraftUpdate.bind(null, state),
  };
}
