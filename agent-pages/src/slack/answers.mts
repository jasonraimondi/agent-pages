import { isRecord } from '../../http.mts';
import { cut, tidy } from '../../slack/line.mts';
import type { Hit, Said } from '../../slack/look.mts';
import { parseJson } from './slack.mts';

const MAX_NAME = 80;

/** The two texts in an answer of Slack. In them only `\n` begins a line: each line of a message has a `>` before it, and other breaks lack it. */
export function partsOf(
  answer: string | null,
  name: string,
): { text: string; paging: string } | null {
  const body = parseJson(answer ?? '');
  if (!isRecord(body) || typeof body[name] !== 'string' || typeof body.pagination_info !== 'string')
    return null;
  return { text: body[name].replace(/[\r\u2028\u2029]/g, ' '), paging: body.pagination_info };
}

/** `host` is the workspace that the link names. */
type FoundHit = Hit & { host: string };

const DMS: Record<string, string> = { DM: 'Direct message', 'Group DM': 'Group message' };

/** Reads the lines above the text of a hit, or gives null when they do not agree with its link. */
function parseHit(block: string): FoundHit | null {
  const [head] = block.split(/^Text:/m);
  const field = (name: string) => head.match(new RegExp(`^${name}: (.*)$`, 'm'))?.[1].trim() ?? '';
  const channel = field('Channel').match(/^(.+) \(ID: ([A-Z0-9]+)\)$/);
  const from = field('From').match(/^(.*?)(?: <[^<>]*>)? \(ID: ([A-Z0-9]+)\)$/);
  const ts = field('Message_ts');
  const link = field('Permalink').match(
    /\((https:\/\/([\w.-]+\.slack\.com)\/archives\/([A-Z0-9]+)\/p(\d+)(?:\?([\w.=&-]*))?)\)$/,
  );
  if (!channel || !from || !link || !/^\d+\.\d{6}$/.test(ts)) return null;
  const [, url, host, linked, digits, query] = link;
  const params = new URLSearchParams(query);
  const thread = params.get('thread_ts');
  if (
    linked !== channel[2] ||
    digits !== ts.replace('.', '') ||
    (params.get('cid') ?? linked) !== linked
  )
    return null;
  if (thread !== null && !/^\d+\.\d{6}$/.test(thread)) return null;
  const isDm = Object.hasOwn(DMS, channel[1]);
  return {
    channel: channel[2],
    isDm,
    where: isDm ? DMS[channel[1]] : cut(tidy(channel[1]), MAX_NAME),
    user: from[2],
    from: cut(tidy(from[1]), MAX_NAME) || 'Somebody',
    ts,
    thread,
    url,
    host,
  };
}

/** The hits of a search. A hit that does not agree with itself is left out, and an answer in another form than expected gives null. */
export function parseSearch(answer: string | null): { hits: FoundHit[]; hasMore: boolean } | null {
  const parts = partsOf(answer, 'results');
  if (!parts) return null;
  const [head, ...rest] = parts.text.split(/^### Result (\d+ of \d+)$/m);
  const blocks = rest.filter((_, i) => i % 2 === 1);
  const isWhole = blocks.length
    ? head.includes(`(${blocks.length} result`) &&
      blocks.every((_, i) => rest[2 * i] === `${i + 1} of ${blocks.length}`)
    : /^No results found\.$/m.test(head);
  if (!isWhole) return null;
  const hits = blocks.map(parseHit).filter((hit) => hit !== null);
  return {
    hits,
    hasMore: hits.length < blocks.length || !parts.paging.startsWith('End of results'),
  };
}

/** The messages of a thread, or null unless they surely reach to its end. `newest` is the last one that a search found. */
export function parseThread(
  answer: string | null,
  { channel, root, newest }: { channel: string; root: string; newest: string },
): Said[] | null {
  const parts = partsOf(answer, 'messages');
  if (!parts?.paging.startsWith('There are no more messages')) return null;
  const [head, ...blocks] = parts.text.split(
    /^(?:=== THREAD PARENT MESSAGE ===|--- Reply \d+ of \d+ ---)$/m,
  );
  const replies = Number(parts.text.match(/^=== THREAD REPLIES \((\d+) of \d+ repl/m)?.[1] ?? 0);
  if (
    blocks.length !== replies + 1 ||
    head.match(/^Channel: .*\(([A-Z0-9]+)\)\s*$/m)?.[1] !== channel
  )
    return null;
  const said = blocks.map((block): Said | null => {
    const from = block.match(/^From: (.*?)(?: <[^<>]*>)?(?: \(([A-Z0-9]+)\))?\s*$/m);
    const ts = block.match(/^Message TS: (\d+\.\d{6})\s*$/m)?.[1];
    return from && ts
      ? { user: from[2] ?? null, from: cut(tidy(from[1]), MAX_NAME) || 'Somebody', ts }
      : null;
  });
  if (
    !said.every((message) => message !== null) ||
    said[0].ts !== root ||
    !said.some(({ ts }) => ts === newest)
  )
    return null;
  return said.sort((a, b) => Number(a.ts) - Number(b.ts));
}
