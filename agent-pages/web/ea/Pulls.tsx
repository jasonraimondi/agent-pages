import type { lines } from '../../src/pulls/pulls.ts';
import { follow, ANSWER_MS } from '../shared/requests.ts';
import { view } from './brief.ts';
import { draw } from './desk.ts';
import { keepPlace } from './navigation.ts';
import { PullsView } from './Pulls.view.tsx';

let cards = new Map<string, ReturnType<typeof lines>>();
let timer: ReturnType<typeof setTimeout> | undefined;
let turn = 0;
let opened = false;
export async function askPulls() {
  clearTimeout(timer);
  const link = view?.links.pulls;
  const asked = ++turn;
  if (!link) {
    if (cards.size) {
      cards.clear();
      keepPlace(draw);
    }
    return;
  }
  try {
    const result = await follow(
      { ...link, href: link.href + (opened ? '' : '?open=1') },
      undefined,
      AbortSignal.timeout(ANSWER_MS),
    );
    if (asked !== turn) return;
    opened = true;
    cards = new Map(result as [string, ReturnType<typeof lines>][]);
    keepPlace(draw);
  } catch {
    if (asked === turn) {
      cards.clear();
      keepPlace(draw);
    }
  } finally {
    if (asked === turn) timer = setTimeout(() => void askPulls(), 60000);
  }
}
export function Pulls({ id }: { id: string }) {
  return <PullsView card={cards.get(id)} />;
}
