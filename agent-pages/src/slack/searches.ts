import * as Effect from 'effect/Effect';
import { z } from 'zod';
import { cut, tidy } from '../../slack/line.ts';
import type { Hit } from '../../slack/look.ts';
import { type Answer, Stamp } from './methods.ts';
import { hasMoreIn, hasWarningIn, type Requests } from './requests.ts';

const MAX_HITS = 20;
export const MAX_NAME = 80;

const Id = z.string().regex(/^[A-Z0-9]+$/);
const RawHit = z.object({
  channel_id: Id,
  author_user_id: Id,
  message_ts: Stamp,
  permalink: z.string(),
  author_name: z.string().nullish(),
  channel_name: z.string().nullish(),
  thread_ts: Stamp.nullish(),
});
const LINK = /^https:\/\/[\w.-]+\.slack\.com\/archives\/([A-Z0-9]+)\/p(\d+)(?:\?([\w.=&-]*))?$/;

/** Reads a hit, or gives null for one that does not agree with its own link. */
function hitOf(raw: unknown): Hit | null {
  const { data } = RawHit.safeParse(raw);
  const [, linked, digits, query] = data?.permalink.match(LINK) ?? [];
  if (!data || linked !== data.channel_id || digits !== data.message_ts.replace('.', '')) {
    return null;
  }
  const params = new URLSearchParams(query);
  const inLink = params.get('thread_ts');
  const thread = data.thread_ts ?? inLink;
  if ((params.get('cid') ?? linked) !== linked || (inLink !== null && inLink !== thread)) {
    return null;
  }
  if (thread !== null && !Stamp.safeParse(thread).success) return null;
  return {
    channel: linked,
    where: cut(tidy(data.channel_name ?? ''), MAX_NAME),
    isDm: linked.startsWith('D'),
    user: data.author_user_id,
    from: data.author_name ?? '',
    ts: data.message_ts,
    thread,
    url: data.permalink,
  };
}

/** A full page without a cursor field does not say that it was the last one. */
const isFullPage = ({
  results,
  response_metadata: meta,
}: Answer<'assistant.search.context'>): boolean =>
  results.messages.length >= MAX_HITS && typeof meta?.next_cursor !== 'string';

const searchesFor = (me: string) => [
  { query: `<@${me}>`, isDms: false },
  { query: `-from:<@${me}>`, isDms: true },
  { query: `from:<@${me}>`, isDms: true },
  { query: `is:thread with:<@${me}> -from:<@${me}>`, isDms: false },
];

const placeOf = ({ channel, where }: Hit, isDm: boolean) => {
  if (isDm) return channel.startsWith('D') ? 'Direct message' : 'Group message';
  return where ? `#${where.replace(/^#/, '')}` : 'A channel';
};

/** What the four searches find since `after`, in seconds. One that fails ends the others. */
export const searchAll = Effect.fnUntraced(function* (slack: Requests, me: string, after: number) {
  const searches = searchesFor(me);
  const answers = yield* Effect.forEach(
    searches,
    ({ query, isDms }) =>
      slack.ask('assistant.search.context', {
        query,
        channel_types: isDms ? ['im', 'mpim'] : ['public_channel', 'private_channel', 'mpim', 'im'],
        after,
        sort: 'timestamp',
        limit: MAX_HITS,
        content_types: ['messages'],
        include_bots: false,
        include_context_messages: false,
        disable_semantic_search: true,
      }),
    { concurrency: 'unbounded' },
  );
  const found = answers.map(({ results }) => results.messages.map(hitOf));
  const all = found.flat();
  const hits = all.filter((hit) => hit !== null);
  // The id of a group message looks like that of a channel, but the searches for direct messages find no channel.
  const inDms = found.filter((_, i) => searches[i].isDms).flat();
  const dms = new Set(inDms.map((hit) => hit?.channel));
  return {
    hits: hits.map((hit) => {
      const isDm = hit.isDm || dms.has(hit.channel);
      return { ...hit, isDm, where: placeOf(hit, isDm) };
    }),
    hasMore:
      hits.length < all.length || answers.some((answer) => hasMoreIn(answer) || isFullPage(answer)),
    hasWarning: answers.some(hasWarningIn),
  };
});
