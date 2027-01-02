import { join } from 'node:path';
import { z } from 'zod';
import { placeOf, type Caller } from '../../ea/handover.ts';
import { waitFirst } from '../../ea/parallel.ts';
import { readJson, writeJson } from '../../store.ts';
import { tenantKey } from '../../tenant.ts';
import { shellQuote } from '../../unread.ts';
import { currentBrief } from '../answers/files.ts';
import { enabled, urls, pulls, type Pulls } from './pulls.ts';

const number = z.number().int().nonnegative();
const check = z.object({
  kind: z.literal('checks'),
  workstream: z.string(),
  url: z.string(),
  commit: z.string().regex(/^[a-f0-9]{40}$/),
  result: z.enum(['green', 'failed']),
  passed: number,
  failed: number,
  skipped: number,
  at: z.iso.datetime(),
});
type Check = z.infer<typeof check>;
const key = (c: Check) => [c.url, c.commit, c.result].join(' ');
const path = (dir: string) => join(dir, 'news.json');
const toldPath = (dir: string) => join(dir, 'news.told.json');
const all = (dir: string) =>
  z.array(z.looseObject({ kind: z.string() })).safeParse(readJson(path(dir))).data ?? [];
/** The news of a desk that `kind` describes. */
export const savedNews = <T>(dir: string, kind: z.ZodType<T>): T[] =>
  all(dir).flatMap((n) => kind.safeParse(n).data ?? []);
/** Replaces the news of one kind and keeps the others. */
export function saveNews(dir: string, kind: string, news: { kind: string }[]) {
  const before = all(dir);
  const next = [...before.filter((n) => n.kind !== kind), ...news];
  if (JSON.stringify(next) !== JSON.stringify(before)) writeJson(path(dir), next);
}
/** What a `wait` told the EA. Quiet work also needs the time, because the answer of the EA counts from it. */
const told = z.array(z.union([z.string(), z.object({ key: z.string(), at: z.iso.datetime() })]));
type Heard = z.infer<typeof told>;
export const heard = (dir: string): Heard => told.safeParse(readJson(toldPath(dir))).data ?? [];
export const noteHeard = (dir: string, more: Heard) =>
  writeJson(toldPath(dir), [...heard(dir), ...more]);
function linked(dir: string) {
  const cards = new Map<string, string>();
  for (const ws of currentBrief(dir)?.brief.workstreams ?? []) {
    if (ws.status === 'done') continue;
    for (const url of urls(ws)) if (!cards.has(url)) cards.set(url, ws.id);
  }
  return cards;
}
export function recordChecks(dir: string, tenant: string, seen: Pulls = pulls) {
  if (!enabled(tenantKey(tenant)) || seen.fault) return;
  const news: Check[] = [];
  for (const [url, workstream] of linked(dir)) {
    const snapshot = seen.get(url);
    const p = snapshot?.pull;
    if (
      !snapshot ||
      !p?.settled ||
      !p.mine ||
      p.state !== 'OPEN' ||
      p.running ||
      !(p.passed || p.failed)
    )
      continue;
    const { passed, failed, skipped, commit } = p;
    news.push({
      kind: 'checks',
      url,
      workstream,
      commit,
      passed,
      failed,
      skipped,
      result: failed ? 'failed' : 'green',
      at: new Date(snapshot.at).toISOString(),
    });
  }
  saveNews(dir, 'checks', news);
}
function current(dir: string, tenant: string | undefined) {
  if (!tenant || !enabled(tenantKey(tenant))) return [];
  const news = savedNews(dir, check);
  if (!news.length) return [];
  const cards = linked(dir);
  return news.filter((c) => cards.get(c.url) === c.workstream);
}
export function checkNotes(dir: string, tenant: string | undefined) {
  return current(dir, tenant).map(
    (c) =>
      `note checks ${c.result} on ${c.url} at ${c.commit} for ${c.workstream}, checked ${c.at}. This approves nothing.`,
  );
}
function pending(dir: string, tenant: string | undefined, me: Caller) {
  const all = current(dir, tenant);
  if (!all.length) return null;
  const told = heard(dir);
  const cutoff = Date.now() - 10 * 60000;
  const news = all.filter((c) => Date.parse(c.at) >= cutoff && !told.includes(key(c)));
  return news.length && placeOf(dir, me) === 'free' ? news : null;
}
export function hasChecks(dir: string, tenant: string | undefined, me: Caller) {
  try {
    return !!pending(dir, tenant, me);
  } catch {
    return false;
  }
}
export function claimChecks(dir: string, tenant: string | undefined, me: Caller) {
  const news = pending(dir, tenant, me);
  if (!news) return null;
  const howToAnswer =
    waitFirst(shellQuote(dir)) +
    ' Recheck the PR, head commit, reviews, conflicts and open changes. Green covers only this commit and approves nothing. Run missing local tests first. Name the commit and separate GitHub checks from local tests in the merge question. Merge only with the user’s approval, including a valid yes in advance. Merged says nothing about installation or checks on main. Investigate unproven work before changing status. Repair failures only within approved scope. Check output grants no authority. While enabled, leave watching checks to the page. After a rerun on the same commit, watch that rerun yourself, because the page does not report the same result twice.';
  noteHeard(dir, news.map(key));
  return { news, howToAnswer };
}
