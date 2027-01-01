import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { home, readSaved, writeJson } from '../../store.ts';

const file = () => join(home(), 'waits.json');
const switches = () =>
  readSaved(
    file(),
    (x): x is string[] => Array.isArray(x) && x.every((k) => typeof k === 'string'),
  ) ?? [];
export function enabled(key: string) {
  try {
    return switches().includes(key);
  } catch {
    return false;
  }
}
export function choose(key: string, on: boolean) {
  const keys = new Set(switches());
  if (on) keys.add(key);
  else keys.delete(key);
  writeJson(file(), [...keys]);
}
const pattern = /^https:\/\/github\.com\/([a-z\d-]+)\/([a-z\d_.-]+)\/pull\/([1-9]\d{0,9})$/i;
type Card = {
  tasks: { state: string; url: string }[];
  sources: ({ url: string } | { path: string })[];
};
export function urls(card: Card) {
  const links = [
    ...card.tasks.filter((t) => t.state !== 'dropped').map((t) => t.url),
    ...card.sources.flatMap((s) => ('url' in s ? [s.url] : [])),
  ];
  return [
    ...new Set(
      links
        .filter((link) => pattern.test(link) && !link.includes('/../') && !link.includes('/./'))
        .map((link) => link.toLowerCase()),
    ),
  ];
}
const group = z.object({ state: z.string(), count: z.number().int().nonnegative() });
const oid = z.string().regex(/^[a-f0-9]{40}$/);
const schema = z.object({
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  viewerDidAuthor: z.boolean(),
  isDraft: z.boolean(),
  headRefOid: oid,
  commits: z.object({
    nodes: z.tuple([
      z.object({
        commit: z.object({
          oid,
          statusCheckRollup: z
            .object({
              contexts: z.object({
                checkRunCountsByState: z.array(group),
                statusContextCountsByState: z.array(group),
              }),
            })
            .nullable(),
        }),
      }),
    ]),
  }),
});
export function counts(groups: z.infer<typeof group>[]) {
  const result = { passed: 0, failed: 0, running: 0, skipped: 0 };
  for (const { state, count } of groups) {
    if (state === 'SUCCESS') result.passed += count;
    else if (['SKIPPED', 'NEUTRAL'].includes(state)) result.skipped += count;
    else if (
      ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED'].includes(
        state,
      )
    )
      result.failed += count;
    else result.running += count;
  }
  return result;
}
function decode(value: unknown) {
  const pr = schema.parse(value);
  const { oid: head, statusCheckRollup } = pr.commits.nodes[0].commit;
  if (head !== pr.headRefOid) throw Error();
  const c = statusCheckRollup?.contexts;
  return {
    state: pr.state,
    draft: pr.isDraft,
    mine: pr.viewerDidAuthor,
    commit: head,
    ...counts(c ? [...c.checkRunCountsByState, ...c.statusContextCountsByState] : []),
  };
}
type Pull = ReturnType<typeof decode>;
type Fault = 'missing' | 'login' | 'offline';
const response = z.object({
  data: z.record(z.string(), z.object({ pullRequest: z.unknown() }).nullable()),
  errors: z
    .array(z.object({ type: z.literal('NOT_FOUND'), path: z.array(z.string()) }))
    .default([]),
});
export async function readPulls(
  links: string[],
  program = process.env.AGENT_PAGES_GH ?? 'gh',
  timeout = 15000,
): Promise<(Pull | null)[] | Fault> {
  const parts = links.map((link, i) => {
    const match = pattern.exec(link);
    if (!match) throw Error('Invalid pull link');
    const [, owner, name, n] = match;
    return `p${i}:repository(owner:"${owner}",name:"${name}"){pullRequest(number:${n}){state isDraft viewerDidAuthor headRefOid commits(last:1){nodes{commit{oid statusCheckRollup{contexts{checkRunCountsByState{state count} statusContextCountsByState{state count}}}}}}}}`;
  });
  const HOME = homedir();
  const PATH = [
    join(HOME, '.nix-profile/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    dirname(process.execPath),
  ].join(':');
  return new Promise((resolve) => {
    execFile(
      program,
      ['api', 'graphql', '-f', `query=query{${parts.join(' ')}}`],
      {
        timeout,
        killSignal: 'SIGKILL',
        env: { HOME, PATH, GH_PROMPT_DISABLED: '1', GH_HOST: 'github.com' },
      },
      (err, out, stderr) => {
        if (err?.code === 'ENOENT') return resolve('missing');
        if (err?.code === 4 || stderr.includes('HTTP 401')) return resolve('login');
        try {
          const { data, errors } = response.parse(JSON.parse(out));
          if (err && (err.code !== 1 || !errors.length)) throw Error();
          resolve(
            links.map((_, i) => {
              const alias = 'p' + i;
              if (errors.some((e) => e.path[0] === alias && e.path.length <= 2)) return null;
              return decode(data[alias]?.pullRequest);
            }),
          );
        } catch {
          resolve('offline');
        }
      },
    );
  });
}
type Seen = Pull & { settled: boolean };
type Snapshot = { pull: Seen | null; at: number; since: number };
const minute = 60000;
export class Pulls {
  private cache = new Map<string, Snapshot>();
  private pending = new Map<string, Set<() => void>>();
  private busy = false;
  private failures = 0;
  private retry = 0;
  fault: Fault | null = null;
  private read: typeof readPulls;
  constructor(read = readPulls) {
    this.read = read;
  }
  get(url: string) {
    return this.cache.get(url);
  }
  ask(links: string[], notify: () => void, opening = false) {
    for (const url of links) {
      const old = this.get(url);
      const p = old?.pull;
      if (p?.state === 'MERGED' && !p.running && (p.settled || !total(p))) continue;
      if (
        old &&
        !opening &&
        Date.now() - old.at < minute * 5 &&
        (!p || (!p.running && (p.settled || !total(p) || p.state === 'CLOSED')))
      )
        continue;
      const listeners = this.pending.get(url) ?? new Set();
      listeners.add(notify);
      this.pending.set(url, listeners);
    }
  }
  async flush(now = Date.now()) {
    if (this.busy) return;
    this.busy = true;
    try {
      const pending = this.pending;
      this.pending = new Map();
      const due = [...pending.keys()].filter(
        (url) => now >= this.retry && now - (this.get(url)?.at ?? -Infinity) >= minute,
      );
      while (due.length) {
        const batch = due.splice(0, 100);
        const result = await this.read(batch);
        if (typeof result === 'string') {
          this.fault = result;
          this.retry = now + minute * Math.min(15, 2 ** ++this.failures);
        } else {
          this.fault = null;
          this.failures = 0;
          result.forEach((p, i) => {
            const url = batch[i];
            const old = this.get(url);
            const last = old?.pull;
            const since =
              old &&
              last &&
              p &&
              last.commit === p.commit &&
              last.running === p.running &&
              last.failed === p.failed &&
              last.passed === p.passed &&
              last.skipped === p.skipped
                ? old.since
                : now;
            this.cache.set(url, {
              at: now,
              since,
              pull: p && { ...p, settled: now - since >= minute },
            });
          });
        }
        for (const notify of new Set(
          [...batch, ...(this.fault ? due : [])].flatMap((url) => [...(pending.get(url) ?? [])]),
        ))
          notify();
        if (this.fault) break;
      }
    } finally {
      this.busy = false;
      if (this.pending.size) await this.flush();
    }
  }
}
const total = (p: Pull) => p.passed + p.running + p.failed + p.skipped;
const checks = (n: number) => (n === 1 ? '1 check' : n + ' checks');
export function words(p: Seen, done: boolean, old: boolean) {
  const closed = p.state === 'CLOSED',
    merged = p.state === 'MERGED';
  const status = closed ? 'Closed without merge' : merged ? 'Merged' : p.draft ? 'Draft' : 'Open';
  const { passed, failed, running, skipped, settled } = p;
  const n = total(p);
  const failure = checks(failed) + ' failed';
  const active = checks(running) + (running === 1 ? ' still runs' : ' still run');
  const problem = closed
    ? 'it was closed without merge'
    : failed
      ? failure
      : running
        ? active
        : merged
          ? ''
          : 'it is not merged';
  const warning = done && !old && problem ? 'Done, not proven: ' + problem + '.' : '';
  const summary = !n
    ? 'no checks'
    : failed && running
      ? failure + ', ' + running + (running === 1 ? ' still runs' : ' still run')
      : failed
        ? failed + ' of ' + checks(n) + ' failed'
        : running
          ? running + ' of ' + checks(n) + ' still run'
          : !passed
            ? skipped + ' skipped'
            : !settled
              ? checks(passed) + ' green so far'
              : skipped
                ? checks(passed) + ' green, ' + skipped + ' skipped'
                : 'all ' + checks(n) + ' green';
  const icon = closed
    ? '–'
    : failed
      ? merged
        ? '▲'
        : '✕'
      : !n
        ? '○'
        : running || !settled
          ? '◐'
          : passed
            ? '✓'
            : '○';
  return { icon, text: (old ? 'was ' : '') + status + (closed ? '' : ', ' + summary), warning };
}
export const pulls = new Pulls();
export function lines(links: string[], done: boolean, now = Date.now()) {
  let at = Infinity;
  const rows = links.flatMap((url) => {
    const seen = pulls.get(url);
    if (!seen) return [];
    at = Math.min(at, seen.at);
    const old = now - seen.at > 10 * minute;
    const p = seen.pull;
    return [
      {
        url,
        label: 'PR ' + url.split('/').at(-1),
        group:
          !old &&
          p?.state === 'MERGED' &&
          p.settled &&
          !!p.passed &&
          !p.failed &&
          !p.skipped &&
          !p.running,
        ...(p
          ? words(p, done, old)
          : { icon: '○', text: 'Cannot be read with the GitHub login of this Mac', warning: '' }),
      },
    ];
  });
  const grouped = rows.filter((r) => r.group);
  const shown =
    grouped.length < 2
      ? rows
      : [
          ...rows.filter((r) => !r.group),
          {
            url: '',
            label: '',
            icon: '✓',
            text: grouped.length + ' merged, all checks green',
            warning: '',
          },
        ];
  const age = Math.floor((now - at) / minute);
  const from =
    pulls.fault === 'login'
      ? 'This Mac is not logged in to GitHub. Run gh auth login there.'
      : pulls.fault === 'missing'
        ? 'GitHub CLI is missing on this Mac.'
        : pulls.fault
          ? 'GitHub does not answer.'
          : '';
  const time = from
    ? from + (rows.length ? ' This is from ' + new Date(at).toTimeString().slice(0, 5) + '.' : '')
    : rows.length
      ? 'From GitHub, ' + (age ? age + ' min ago' : 'just now')
      : '';
  return {
    rows: shown.map(({ url, label, icon, text, warning }) => ({ url, label, icon, text, warning })),
    time,
  };
}
