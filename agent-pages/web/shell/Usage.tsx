import { useEffect, useState } from 'react';
import type { Plan } from '../../src/usage/usage.ts';
import { rootUrl } from './root.ts';
import { UsageView } from './Usage.view.tsx';

const minute = 60_000;
const ANSWER_MS = 10_000;
const timestamp = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function duration(seconds: number) {
  if (seconds % 86400 === 0) return seconds / 86400 + 'd';
  if (seconds % 3600 === 0) return seconds / 3600 + 'h';
  return seconds % 60 === 0 ? seconds / 60 + 'm' : seconds + 's';
}

/** When a limit has surely started again, also where its reset time is not known. */
const endOf = (
  resetsAt: number | undefined,
  windowSeconds: number | undefined,
  fetchedAt: number,
) => resetsAt ?? (windowSeconds === undefined ? Infinity : fetchedAt + windowSeconds * 1000);

function readAt(fetchedAt: number, now: number) {
  const date = new Date(fetchedAt);
  return date.toDateString() === new Date(now).toDateString()
    ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function bar({ name, fetchedAt, limits }: Plan, now: number) {
  const percentages: number[] = [];
  const rows = limits.map(({ name, used, resetsAt, windowSeconds }) => {
    const end = endOf(resetsAt, windowSeconds, fetchedAt);
    const label = windowSeconds ? name + ' (' + duration(windowSeconds) + ')' : name;
    if (end <= now)
      return {
        label,
        left: 'Unknown',
        reset: resetsAt === undefined ? 'Reset time unknown' : 'Reset ' + timestamp(resetsAt),
      };
    // A limit that has a little left is not full.
    const percent = used < 1 ? Math.min(99, Math.round(used * 100)) : Math.round(used * 100);
    percentages.push(percent);
    return {
      label,
      left: Math.max(0, 100 - percent) + '% left',
      reset: resetsAt === undefined ? 'Reset time unknown' : 'Resets ' + timestamp(resetsAt),
    };
  });
  return {
    name,
    rows,
    fullest: percentages.length ? Math.max(...percentages) : null,
    fetched: timestamp(fetchedAt),
    date: now >= fetchedAt + 10 * minute ? readAt(fetchedAt, now) : '',
  };
}

// Whether the last answer had plans, so that the row has its height before the next one comes.
const REMEMBERED = 'has-usage';
function hadPlans() {
  try {
    return localStorage.getItem(REMEMBERED) === 'yes';
  } catch {
    return false;
  }
}
function remember(hasPlans: boolean) {
  try {
    localStorage.setItem(REMEMBERED, hasPlans ? 'yes' : 'no');
  } catch {}
}

/** Gives the second account of a maker a number of its own. */
function named(plans: Plan[]) {
  const counts = new Map<string, number>();
  return plans.map((plan) => {
    const count = (counts.get(plan.name) ?? 0) + 1;
    counts.set(plan.name, count);
    return count === 1 ? plan : { ...plan, name: `${plan.name} ${count}` };
  });
}

export type Bar = ReturnType<typeof bar>;

export function Usage() {
  const [bars, setBars] = useState<Bar[]>([]);
  const [isShown, setShown] = useState(hadPlans);
  useEffect(() => {
    let timer: number;
    let expiry: number;
    let last: Plan[] = [];
    function show(plans: Plan[]) {
      clearTimeout(expiry);
      const now = Date.now();
      setBars(named(plans).map((plan) => bar(plan, now)));
      setShown(plans.length > 0);
      remember(plans.length > 0);
      const changes = plans.flatMap((plan) => [
        plan.fetchedAt + 10 * minute,
        ...plan.limits.map((limit) => endOf(limit.resetsAt, limit.windowSeconds, plan.fetchedAt)),
      ]);
      const next = Math.min(...changes.filter((time) => time > now));
      if (next - now <= 2 * minute) expiry = window.setTimeout(() => show(plans), next - now);
    }
    let request: AbortController | undefined;
    function stop() {
      clearTimeout(timer);
      request?.abort();
    }
    async function refresh() {
      stop();
      if (document.hidden) {
        clearTimeout(expiry);
        return;
      }
      if (last.length) show(last);
      request = new AbortController();
      const { signal } = request;
      try {
        const response = await fetch(new URL('api/usage', rootUrl), {
          signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]),
        });
        if (!response.ok) throw new Error('No usage');
        const plans: Plan[] = await response.json();
        if (signal.aborted) return;
        last = plans;
        show(plans);
      } catch {
        // The last numbers stay, with their date once they are old.
      }
      if (!signal.aborted) timer = window.setTimeout(refresh, minute);
    }
    document.addEventListener('visibilitychange', refresh);
    void refresh();
    return () => {
      stop();
      clearTimeout(expiry);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return isShown ? <UsageView bars={bars} /> : null;
}
