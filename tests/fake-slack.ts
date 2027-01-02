import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { ME, type Message } from './fake-claude.ts';

export const KEY = 'xoxp-FAKE-1111-2222-lantern';
/** Every method that the pages may ever ask Slack for, written a second time on purpose: a new one has to be added here too. */
export const ALLOWED = ['auth.test', 'assistant.search.context', 'conversations.history', 'conversations.replies', 'users.info'];
export const SCOPES = [
  'search:read.public', 'search:read.private', 'search:read.im', 'search:read.mpim',
  'channels:history', 'groups:history', 'im:history', 'mpim:history', 'users:read', 'usergroups:read',
];

type Fault = (res: ServerResponse) => void;
type Args = Record<string, any>;

const rootOf = (m: Message) => `${m.channel.id}/${m.thread ?? m.ts}`;

/** The hits of a search, newest first, by the four queries that the pages send. */
function searchIn(messages: Message[], { query, channel_types, after, limit }: Args): Message[] {
  const who = query.match(/<@(\w+)>/)[1];
  const mine = (m: Message) => m.from.id === who;
  const joined = new Set(messages.filter(mine).map(rootOf));
  const asks: Record<string, (m: Message) => boolean> = {
    [`<@${who}>`]: (m) => m.text.includes(`<@${who}`),
    [`-from:<@${who}>`]: (m) => !mine(m),
    [`from:<@${who}>`]: mine,
    [`is:thread with:<@${who}> -from:<@${who}>`]: (m) => m.thread !== undefined && !mine(m) && joined.has(rootOf(m)),
  };
  const kindOf = ({ channel: { label } }: Message) => (label === 'DM' ? 'im' : label === 'Group DM' ? 'mpim' : 'public_channel');
  return messages.filter((m) => Number(m.ts) >= after && channel_types.includes(kindOf(m)) && asks[query](m))
    .sort((a, b) => Number(b.ts) - Number(a.ts)).slice(0, limit);
}

export const hitOf = ({ channel, from, ts, text, thread }: Message) => ({
  author_name: from.name, author_user_id: from.id, team_id: 'T00SHOP', channel_id: channel.id, channel_name: channel.label.replace('#', ''), message_ts: ts, content: text,
  is_author_bot: false, permalink: `https://lantern-and-fern.slack.com/archives/${channel.id}/p${ts.replace('.', '')}${thread ? `?thread_ts=${thread}&cid=${channel.id}` : ''}`,
});

/** A message as Slack gives it, where the first one of a thread also tells of its replies. */
function shown(messages: Message[], m: Message) {
  const replies = messages.filter(({ channel, thread }) => channel.id === m.channel.id && thread === m.ts).map(({ ts }) => ts).sort();
  return {
    type: 'message', user: m.from.id, text: m.text, ts: m.ts, client_msg_id: `id-${m.ts}`, ...m.more, ...((m.thread || replies.length > 0) && { thread_ts: m.thread ?? m.ts }), ...(replies.length > 0 && { reply_count: replies.length, latest_reply: replies.at(-1) }),
  };
}

/** The newest messages of a conversation, newest first. A reply is there only when it was sent to the conversation too. */
function historyIn(messages: Message[], { channel, oldest, limit }: Args) {
  const all = messages.filter((m) => m.channel.id === channel && Number(m.ts) > Number(oldest) && (!m.thread || (m.more as Args)?.subtype === 'thread_broadcast')).sort((a, b) => Number(b.ts) - Number(a.ts));
  const isCut = all.length > Number(limit);
  return { ok: true, has_more: isCut, ...(isCut && { response_metadata: { next_cursor: 'bmV4dA==' } }), messages: all.slice(0, Number(limit)).map((m) => shown(messages, m)) };
}

/** One page of a thread, the first message included. A cursor is the number of messages before the page. */
function threadIn(messages: Message[], { channel, ts, oldest = '0', limit, cursor = '0' }: Args) {
  const all = messages.filter((m) => m.channel.id === channel && (m.ts === ts || (m.thread === ts && Number(m.ts) >= Number(oldest)))).sort((a, b) => Number(a.ts) - Number(b.ts));
  if (!all.length) return { ok: false, error: 'thread_not_found' };
  const end = Number(cursor) + Number(limit);
  return {
    ok: true, has_more: end < all.length, ...(end < all.length && { response_metadata: { next_cursor: `${end}` } }),
    messages: all.slice(Number(cursor), end).map((m) => shown(messages, m)),
  };
}

export const answer = (body: unknown, headers: Record<string, string> = {}, code = 200): Fault => (res) => {
  res.writeHead(code, headers);
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
export const hang: Fault = () => {};

/**
 * A Slack and a 1Password for one test. A server with `env` asks this Slack, and gets its key through the real
 * `bin/secret`, which finds only the `op` in `folder`. That one hangs while `lock()` holds.
 */
export async function fakeSlack(t: TestContext, folder: string) {
  mkdirSync(folder, { recursive: true });
  const [program, op, security, keyFile, calls, locked] = ['secret', 'op', 'security', 'slack-key', 'op-calls', 'locked'].map((name) => join(folder, name));
  const script = (path: string, text: string) => {
    writeFileSync(path, `#!/bin/sh\n${text}\n`);
    chmodSync(path, 0o755);
  };
  // The folder of Homebrew is not in this path, so the real `op` cannot run.
  script(program, `PATH='${folder}:/usr/bin:/bin' exec '${join(import.meta.dirname, '..', 'bin', 'secret')}' "$@"`);
  script(op, `echo "$$ $* token=$OP_SERVICE_ACCOUNT_TOKEN" >> '${calls}'
while [ -e '${locked}' ]; do /bin/sleep 0.05; done
exec /bin/cat '${keyFile}'`);
  script(security, 'echo the-token-of-the-agents');
  writeFileSync(keyFile, `${KEY}\n`);
  const asked: { name: string; key: string | undefined; method: string | undefined; body: string }[] = [];
  const slack = {
    env: { AGENT_PAGES_SLACK_URL: '', AGENT_PAGES_SLACK_SECRET: program },
    /** The scopes of the key, or null for an answer that names none. */
    scopes: [...SCOPES] as string[] | null,
    /** Each request so far. */
    asked,
    fault: null as Fault | null,
    /** The workspace, for the searches and threads. */
    messages: [] as Message[],
    /** Answers a request in another way, or gives nothing for the usual one. `n` counts the requests of this method from 1 on. */
    on: null as ((name: string, args: Args, n: number, usual: () => any) => Fault | void) | null,
    setKey: (key: string | null) => (key === null ? rmSync(keyFile) : writeFileSync(keyFile, key)),
    /** Lets each `op` from now on hang, until `unlock()`. */
    lock: () => writeFileSync(locked, ''),
    unlock: () => rmSync(locked, { force: true }),
    /** Each time that `op` ran. The file can be there before its line is, so only whole lines count. */
    reads: () => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').slice(0, -1) : []).map((line) => {
      const [, pid, args] = line.match(/^(\d+) (.*)$/)!;
      return { pid: Number(pid), args };
    }),
  };
  const server = createServer(async (req, res) => {
    const body = Buffer.concat(await req.toArray()).toString();
    const name = req.url!.replace('/api/', '');
    asked.push({ name, key: req.headers.authorization, method: req.method, body });
    if (slack.fault) return slack.fault(res);
    const args: Args = req.headers['content-type']?.startsWith('application/json') ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body));
    const usual = () => {
      if (name === 'auth.test') return { ok: true, url: 'https://lantern-and-fern.slack.com/', team: 'Lantern and Fern', user: 'robin', team_id: 'T00SHOP', user_id: ME.id };
      if (name === 'assistant.search.context') return { ok: true, results: { messages: searchIn(slack.messages, args).map(hitOf) }, response_metadata: { next_cursor: '' } };
      if (name === 'conversations.history') return historyIn(slack.messages, args);
      if (name === 'conversations.replies') return threadIn(slack.messages, args);
      const person = slack.messages.find(({ from }) => from.id === args.user)?.from;
      return name === 'users.info' && person ? { ok: true, user: { id: person.id, name: 'handle', profile: { display_name: person.name } } } : { ok: false, error: 'unknown_method' };
    };
    const other = slack.on?.(name, args, asked.filter((one) => one.name === name).length, usual);
    if (other) return other(res);
    answer(usual(), slack.scopes ? { 'x-oauth-scopes': slack.scopes.join(',') } : {})(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  slack.env.AGENT_PAGES_SLACK_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/`;
  t.after(() => {
    slack.unlock();
    server.closeAllConnections();
    server.close();
    assert.deepEqual(asked.filter(({ name }) => !ALLOWED.includes(name)), [], 'Slack was asked for something that is not allowed');
  });
  return slack;
}
