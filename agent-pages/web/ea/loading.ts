import { askPulls } from './Pulls.tsx';
import { conflicts, lostConnection } from '../../answer.mjs';
import { askLater, follow, request } from '../shared/requests.ts';
import { $, tick, draw } from './desk.ts';
import { talk, linear } from './messages.ts';
import { answers, overall, overallDraft } from './answers.ts';
import { dropped } from './kept.ts';
import { keepPlace } from './navigation.ts';
import { view, loaded, show } from './brief.ts';
import type { BriefView, Agent } from './types.ts';

// Whether an EA is open for this desk, as the server last said.
export let ea: Agent | null = null;
export let startError = '';
export let closeError = '';
export let isClosing = false;

let askedEa = false;
// The place of the start button that the user pressed, which stays there with the focus while the EA starts.
export let startedAt: string | null = null;

export let offlineLoad = false;

export let problem: string | null = null;

export async function closeOld() {
  if (isClosing) return;
  isClosing = true;
  closeError = '';
  draw();
  const next = await follow(ea!.handover!.links!.close, {}).catch((err) => {
    closeError = lostConnection(err)
      ? 'No answer from the server, so this page cannot tell whether it closed.'
      : `Not closed: ${err.message}.`;
  });
  isClosing = false;
  if (next) return showEa(next as Agent);
  draw();
  askEaLater(0);
}

export function requestStart(place: string, isStarting: boolean) {
  if (isStarting) return;
  startError = '';
  startedAt = place;
  const before = ea;
  ea = { ...ea!, state: 'starting', text: 'Starting your EA…' };
  draw();
  follow(view!.links.start, {}).then(
    (next) => {
      showEa(next as Agent);
    },
    (err) => {
      startError = lostConnection(err) ? 'No connection, so nothing started.' : err.message;
      showEa(before!);
    },
  );
}

const RETRY_MS = 3_000;
let loading = Promise.resolve();
const askViewLater = askLater(() => load({ resend: false }));
const askUnreadLater = askLater(async () => {
  const asked = view;
  const unread = (await request('api/unread')) as BriefView['unread'];
  // A view that loaded in the meantime is newer and has planned the next request.
  if (view !== asked) return;
  const before = view!.unread;
  view!.unread = unread;
  draw();
  // A `wait` that takes a message tells the server nothing, so the page asks for the new state of the message.
  if (unread?.message !== before?.message) {
    void load({ resend: false });
    askEaLater(0);
  }
  askUnreadLater(unread?.askAgainIn);
});

export const askEaLater = askLater(async () => {
  if (!view?.links.ea) return;
  const asked = ea;
  const next = (await request(view!.links.ea.href)) as Agent;
  // A press or its answer in the meantime is newer, and plans the next request.
  if (ea !== asked) return;
  if (next.state !== ea?.state) startError = '';
  showEa(next);
});
function showEa(next: Agent) {
  const pressed = document.activeElement?.closest('.start-ea, .close-old');
  if (next.handover?.links?.close?.href !== ea?.handover?.links?.close?.href) closeError = '';
  ea = next;
  if (ea.state !== 'starting') startedAt = null;
  keepPlace(draw);
  if (pressed && !pressed.isConnected)
    ((pressed.matches('.start-ea') && $('.start-ea')) || $('.new-request'))?.focus({
      preventScroll: true,
    });
  askEaLater(ea.askAgainIn);
}

function retryPending() {
  if (overallDraft.pending() && conflicts(overall).length === 0) void overallDraft.save();
  for (const answer of [...answers.values(), ...dropped.values()]) {
    if (answer.draft.pending() && conflicts(answer).length === 0) void answer.draft.save();
  }
}

export function load({ resend = true } = {}) {
  loading = loading
    .then(async () => {
      try {
        const asked = tick();
        const [next, first] = await Promise.all([
          request('api/view' + talk.query()) as Promise<
            (BriefView & { moved?: never }) | { moved: string }
          >,
          // The line about the EA comes with the brief, so that it does not move what he is about to tap. Herdr can be slow.
          ea === null
            ? Promise.race([
                request('api/ea').catch(() => null) as Promise<Agent | null>,
                new Promise<void>((done) => setTimeout(done, 1_000)),
              ])
            : null,
        ]);
        ea ??= first ?? null;
        if (next.moved) {
          talk.moveTo(next.moved.match(/\/ea\/([^/]+)\/$/)![1]);
          location.replace(next.moved);
          return;
        }
        const unreadBefore = view?.unread?.message;
        show(next as BriefView, asked);
        offlineLoad = false;
        problem = null;
        askViewLater();
        linear.follow();
        void askPulls();
        // A save the server refused, or one made on the brief before this one.
        if (resend) retryPending();
        if (!askedEa) {
          askedEa = true;
          askEaLater(ea?.askAgainIn ?? 0);
        } else if (view!.unread?.message !== unreadBefore) {
          askEaLater(0);
        }
        askUnreadLater(view!.unread?.askAgainIn);
      } catch (err) {
        if (lostConnection(err)) {
          if (!loaded) {
            offlineLoad = true;
            problem = null;
            draw();
          }
          askViewLater(RETRY_MS);
          return;
        }
        if (loaded) throw err;
        problem = err instanceof Error ? err.message : String(err);
        draw();
      }
    })
    .catch(console.error);
  return loading;
}
