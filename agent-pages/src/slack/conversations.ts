import * as Effect from 'effect/Effect';
import type { Conversation, Hit } from '../../slack/look.ts';
import { isAnswerOf } from './content.ts';
import type { SlackMessage } from './methods.ts';
import { hasMoreIn, hasWarningIn, type Requests } from './requests.ts';

const MAX_MESSAGES = 100;
const MAX_PAGES = 5;

const byTime = (a: SlackMessage, b: SlackMessage) => Number(a.ts) - Number(b.ts);

/** The messages of a thread from the oldest on, or null unless they surely reach to its end. */
const readThread = Effect.fnUntraced(function* (
  slack: Requests,
  { channel, last }: Conversation,
  root: string,
  after: number,
) {
  const messages = new Map<string, SlackMessage>();
  let cursor = '';
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = yield* slack.ask('conversations.replies', {
      channel,
      ts: root,
      oldest: `${after}.000000`,
      limit: `${MAX_MESSAGES}`,
      ...(cursor && { cursor }),
    });
    for (const message of answer.messages) messages.set(message.ts, message);
    if (hasWarningIn(answer)) return null;
    if (!hasMoreIn(answer)) {
      const all = [...messages.values()].sort(byTime);
      const end = Number(all.at(-1)?.ts);
      // For the time stamp of a reply Slack can give that reply alone, so each message has to name the thread.
      const isWhole =
        messages.has(last.ts) &&
        all.every(({ ts, thread_ts }) => (thread_ts ?? ts) === root) &&
        all.every(({ latest_reply }) => Number(latest_reply ?? 0) <= end);
      return isWhole ? all : null;
    }
    cursor = answer.response_metadata?.next_cursor ?? '';
    if (!cursor) return null;
  }
  return null;
});

/**
 * The newest direct messages outside of threads from the oldest on, or null unless they surely hold all since his last one. A
 * hit does not say what hangs on its message, or whether an app sent it, so they are read from the conversation itself.
 */
const readDirects = Effect.fnUntraced(function* (
  slack: Requests,
  { channel }: Conversation,
  { hits, after, me }: Found,
) {
  const answer = yield* slack.ask('conversations.history', {
    channel,
    oldest: `${after}.000000`,
    limit: `${MAX_MESSAGES}`,
  });
  const all = answer.messages.toSorted(byTime);
  const last = all.findLastIndex((message) => isAnswerOf(me, message));
  if (hasWarningIn(answer) || (last < 0 && hasMoreIn(answer))) return null;
  const isNew = (ts: string) => last < 0 || Number(ts) > Number(all[last].ts);
  const read = new Set(all.map(({ ts }) => ts));
  const found = hits.filter((hit) => hit.channel === channel);
  // The replies of a thread are not in the answer. One is known only when a hit names its thread, which is a conversation of its own.
  const isWhole =
    found.every(({ ts, thread }) => thread !== null || !isNew(ts) || read.has(ts)) &&
    all.every(({ latest_reply }) => !latest_reply || found.some(({ ts }) => ts === latest_reply)) &&
    all.slice(last + 1).every(({ ts, thread_ts }) => read.has(thread_ts ?? ts));
  return isWhole ? all : null;
});

/** What the searches found since `after`, in seconds, for the user with the id `me`. */
type Found = { hits: Hit[]; after: number; me: string };

export const readConversation = (slack: Requests, conversation: Conversation, found: Found) =>
  conversation.root === null
    ? readDirects(slack, conversation, found)
    : readThread(slack, conversation, conversation.root, found.after);
