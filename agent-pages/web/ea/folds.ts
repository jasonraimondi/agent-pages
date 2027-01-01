import { holdStill } from '../shared/place.ts';
import { request } from '../shared/requests.ts';
import type { PastAnswer } from '../../ea/log.ts';
import { draw, openFolds } from './desk.ts';
import { view } from './brief.ts';
import type { Card } from './types.ts';

// The past answers that were loaded, by workstream. The server sends them only when the user opens their fold.
export const past = new Map<
  string,
  {
    answers: PastAnswer[];
    unreadable: number[];
    count: number | null;
    missing: number | null;
    status: string;
  }
>();

export const toggleFold = (key: string) => (e: { currentTarget: HTMLDetailsElement }) => {
  if (e.currentTarget.open) openFolds.add(key);
  else openFolds.delete(key);
};

/** Opens every fold that hides an element. */
export function unfold(element: Element) {
  for (let fold = element.closest('details'); fold; fold = fold.parentElement!.closest('details'))
    fold.open = true;
}

/** Loads the past answers of a workstream. What was loaded before stays on the page until the answer comes. */
export async function loadPast({
  id,
  past: { count, unreadable: missing = 0, href },
}: Card & { past: NonNullable<Card['past']> }) {
  const { answers = [], unreadable = [] } = past.get(id) ?? {};
  const asked = {
    answers,
    unreadable,
    count,
    missing,
    status: answers.length || unreadable.length ? '' : 'Loading…',
  };
  past.set(id, asked);
  draw();
  const answer = await request(href).then(
    (found) => ({
      ...(found as { answers: PastAnswer[]; unreadable: number[] }),
      count,
      missing,
      status: '',
    }),
    (err) => ({ ...asked, count: null, missing: null, status: `Not loaded: ${err.message}` }),
  );
  if (past.get(id) !== asked) return;
  past.set(id, answer);
  holdStill(draw);
}

/** Loads the open folds again whose answers are not the ones that the view counts. */
export function refreshPast() {
  for (const ws of view!.workstreams) {
    const shown = past.get(ws.id);
    if (
      ws.past &&
      openFolds.has(`${ws.id}/past`) &&
      (shown?.count !== ws.past.count || shown?.missing !== (ws.past.unreadable ?? 0))
    ) {
      void loadPast({ ...ws, past: ws.past });
    }
  }
}

export function toggleNewerFold(key: string) {
  if (!openFolds.delete(key)) openFolds.add(key);
  draw();
}
