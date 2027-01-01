import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { runsOf } from '../../slack/line.mts';
import { conversationsOf, DAYS, type Look, threadsOf, toJudge } from '../../slack/look.mts';
import { parseSearch, parseThread, partsOf } from './answers.mts';
import { ARGS, type Call, Claude, READ, SEARCH } from './claude.mts';
import { Fault } from './fault.mts';
import { Slack } from './slack.mts';

const MAX_HITS = 20;
const MAX_MESSAGES = 100;

/** `me` is the user id that Slack proved, in this look or in the one before that gave it. */
export type Result = Look & { me: string | null };

const listed = (calls: Call[]) => calls.map(({ input }) => JSON.stringify(input)).join('\n');

const askSearches = (calls: Call[]) =>
  `Call ${SEARCH} exactly four times, all at once, with exactly these inputs. Only put the user_id of ME in place of the letters ME in <@ME>, and leave from:me as it is. Add no field, make no other call and get no second page.
${listed(calls)}
Then answer with an empty list.`;

const askThreads = (
  calls: Call[],
  named: { ref: string; channel: string; root: string | null }[],
) => `${
  calls.length
    ? `Call ${READ} exactly ${calls.length} times, all at once, with exactly these inputs. Make no other call.\n${listed(calls)}`
    : 'Make no call.'
}
Then answer once for each of these:
${named.map(({ ref, channel, root }) => (root ? `${ref}: the thread ${channel} ${root}` : `${ref}: the direct messages of channel ${channel} that the searches found outside of threads`)).join('\n')}
"waits": whether what others wrote after the last message of ME asks ME something, asks ME to do something, or waits for a decision or review of ME. FYI, thanks and words for somebody else do not count. When in doubt, true.
"line": one line in your own words, at most 120 characters, that says what is wanted.`;

function searchesFrom(after: number): Call[] {
  const all = {
    after: `${after}`,
    sort: 'timestamp',
    limit: MAX_HITS,
    content_types: 'messages',
    include_context: false,
    include_bots: false,
  };
  return [
    { keywords: ['<@ME>'], ...all },
    { channel_types: 'im,mpim', filters: '-from:<@ME>', ...all },
    // Only direct messages: whether he wrote last in a thread, the thread itself says.
    // Slack itself knows who `me` is, so the sender of these hits proves the id that the model put into the other searches.
    { channel_types: 'im,mpim', filters: 'from:me', ...all },
    { filters: 'is:thread with:<@ME> -from:<@ME>', ...all },
  ].map((input) => ({ tool: SEARCH, input }));
}

const readAll = Effect.fnUntraced(function* (claude: Claude, known: string | null) {
  yield* claude.connect();
  const at = yield* Clock.currentTimeMillis;
  const after = Math.floor(at / 1000) - DAYS * 24 * 60 * 60;
  const searches = searchesFrom(after);
  const found = yield* claude.say(askSearches(searches), searches, 'searches');
  const results = found.texts.map(parseSearch);
  if (!results.every((result) => result !== null)) return yield* new Fault({ kind: 'searches' });
  const { me } = claude;
  const senders = new Set(results[2].hits.map(({ user }) => user));
  const proven = senders.size ? [...senders][0] : known;
  if (senders.size > 1 || (proven !== null && proven !== me)) {
    return yield* new Fault({ kind: 'searches' });
  }
  const hits = results.flatMap((result) => result.hits);
  const own = hits.filter(({ host }) => host === hits[0].host);
  const hasMore = own.length < hits.length || results.some((result) => result.hasMore);

  const conversations = conversationsOf(own, me);
  const named = toJudge(conversations);
  const inThreads = named.flatMap(({ root, ...rest }) =>
    root === null ? [] : [{ root, ...rest }],
  );
  const reads = inThreads.map(({ channel, root }) => ({
    tool: READ,
    input: {
      channel_id: channel,
      message_ts: root,
      oldest: `${after}.000000`,
      limit: MAX_MESSAGES,
    },
  }));
  const read = named.length
    ? yield* claude.say(askThreads(reads, named), reads, 'answer')
    : { texts: [], answers: [] };
  const textIn = (name: string) => (answer: string | null) =>
    partsOf(answer, name)?.text ?? answer ?? '';
  const texts = [...found.texts.map(textIn('results')), ...read.texts.map(textIn('messages'))];
  const said = new Map(
    inThreads.map(({ id, channel, root, last }, i) => [
      id,
      parseThread(read.texts[i], { channel, root, newest: last.ts }),
    ]),
  );

  const isProven = proven !== null;
  const raw = runsOf(texts.join('\n'));
  const threads = threadsOf(conversations, { me, isProven, said, answers: read.answers, raw });
  return { at, threads, hasMore, isProven, me: proven } satisfies Result;
});

/** Looks at Slack once. The model only says whether a thread waits on the user, and why: every fact comes from the raw answers of Slack. */
export const readSlack = Effect.fnUntraced(function* (limitMs: number, known: string | null) {
  const slack = yield* Slack;
  const talk = slack.talk(ARGS, (write) => {
    const claude = new Claude(write);
    return { take: claude.take, use: readAll(claude, known) };
  });
  return yield* Effect.timeoutOrElse(talk, {
    duration: limitMs,
    orElse: () => Effect.fail(new Fault({ kind: 'slow' })),
  });
});
