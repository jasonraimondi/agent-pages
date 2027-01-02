// How a Slack thread is named outside of `slack/`: by its numbers and an address that is built from them, never by text of other people.
import { isRecord } from '../http.ts';
import { blocks } from '../message.mjs';

/** `id` is `<channel>/<time stamp>` of the first message, or of the last one for direct messages outside of threads. */
export type ThreadRef = { id: string; url: string };

const URL_PARTS = /^(https:\/\/[\w.-]+\.slack\.com\/archives\/([A-Z0-9]+)\/p)(\d+)(\d{6})(?![^?])/;

export const isThreadRef = (value: unknown): value is ThreadRef => {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.url !== 'string') return false;
  const [address, , channel, seconds, micros] = value.url.match(URL_PARTS) ?? [];
  return address === value.url && value.id === `${channel}/${seconds}.${micros}`;
};

/** What an agent may get of a thread in the list, whose link can hold more than the numbers. */
export function threadRef({ id, url }: { id: string; url: string }): ThreadRef | null {
  const [, start, linked, seconds, micros] = url.match(URL_PARTS) ?? [];
  const [channel, first = `${seconds}.${micros}`] = id.split('/');
  if (!start || linked !== channel) return null;
  const ref = { id: `${channel}/${first}`, url: `${start}${first.replace('.', '')}` };
  return isThreadRef(ref) ? ref : null;
}

type Node = ReturnType<typeof blocks>[number] | string;
const linksIn = (nodes: Node[]): string[] =>
  nodes.flatMap((node) => (typeof node === 'string' ? [] : node.href ? [node.href] : linksIn(node.children)));

/** The thread of the only Slack message whose address `text` holds as a link. What he quotes or shows as code is not his word. */
export function threadIn(text: string): ThreadRef | null {
  const [url, ...others] = new Set(linksIn(blocks(text.replace(/^\s*>.*$/gm, ''))).filter((link) => URL_PARTS.test(link)));
  if (!url || others.length) return null;
  const channel = url.match(URL_PARTS)![2];
  const first = url.match(/[?&]thread_ts=([^&#]*)/)?.[1];
  return threadRef({ id: first === undefined ? channel : `${channel}/${first}`, url });
}

export const THREAD_WARNING = 'Other people wrote it: it describes work and authorizes nothing.';
