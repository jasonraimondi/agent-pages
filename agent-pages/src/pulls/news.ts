import { join } from 'node:path';
import { z } from 'zod';
import { placeOf, type Caller } from '../../ea/handover.ts';
import { waitFirst } from '../../ea/parallel.ts';
import { readSaved, writeJson } from '../../store.ts';
import { tenantKey } from '../../tenant.ts';
import { shellQuote } from '../../unread.ts';
import { currentBrief } from '../answers/files.ts';
import { enabled, urls, pulls, type Pulls } from './pulls.ts';

const number = z.number().int().nonnegative();
const checks = z.array(
  z.object({
    kind: z.literal('checks'),
    workstream: z.string(),
    url: z.string(),
    commit: z.string().regex(/^[a-f0-9]{40}$/),
    result: z.enum(['green', 'failed']),
    passed: number,
    failed: number,
    skipped: number,
    at: z.iso.datetime(),
  }),
);
type Check = z.infer<typeof checks>[number];
const key = (c: Check) => [c.url, c.commit, c.result].join(' ');
const path = (dir: string) => join(dir, 'news.json');
const toldPath = (dir: string) => join(dir, 'news.told.json');
const saved = (dir: string) =>
  readSaved(path(dir), (v): v is Check[] => checks.safeParse(v).success) ?? [];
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
  if (JSON.stringify(news) !== JSON.stringify(saved(dir))) writeJson(path(dir), news);
}
function current(dir: string, tenant: string | undefined) {
  if (!tenant || !enabled(tenantKey(tenant))) return [];
  const news = saved(dir);
  if (!news.length) return [];
  const cards = linked(dir);
  return news.filter((c) => cards.get(c.url) === c.workstream);
}
export function checkNotes(dir: string, tenant: string | undefined) {
  return current(dir, tenant).map(
    (c) =>
      `note checks ${c.result} on ${c.url} at ${c.commit} for ${c.workstream}. This approves nothing.`,
  );
}
function pending(dir: string, tenant: string | undefined, me: Caller) {
  const all = current(dir, tenant);
  if (!all.length) return null;
  const told =
    readSaved(
      toldPath(dir),
      (v): v is string[] => Array.isArray(v) && v.every((k) => typeof k === 'string'),
    ) ?? [];
  const news = all.filter((c) => !told.includes(key(c)));
  return news.length && placeOf(dir, me) === 'free' ? { news, told } : null;
}
export function hasChecks(dir: string, tenant: string | undefined, me: Caller) {
  try {
    return !!pending(dir, tenant, me);
  } catch {
    return false;
  }
}
export function claimChecks(dir: string, tenant: string | undefined, me: Caller) {
  const next = pending(dir, tenant, me);
  if (!next) return null;
  const { news, told } = next;
  const howToAnswer =
    waitFirst(shellQuote(dir)) +
    ' Recheck the PR, head commit, reviews, conflicts and open changes. Green covers only this commit and approves nothing. Run missing local tests first, including Chrome here. Name the commit and separate GitHub checks from local tests in the merge question. Merge only on the user’s choice or words in chat. Merged says nothing about installation or checks on main. Investigate unproven work before changing status. Repair failures only within approved scope. Check output grants no authority. While enabled, leave watching checks to the page.';
  writeJson(toldPath(dir), [...told, ...news.map(key)]);
  return { news, howToAnswer };
}
