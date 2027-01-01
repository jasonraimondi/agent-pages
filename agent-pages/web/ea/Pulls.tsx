import type { lines } from '../../src/pulls/pulls.ts';
import { follow, ANSWER_MS } from '../shared/requests.ts';
import { view } from './brief.ts';
import { draw } from './desk.ts';
import { keepPlace } from './navigation.ts';
import { PullsView } from './Pulls.view.tsx';

type CardLines = ReturnType<typeof lines>;
function isCard(entry: unknown): entry is [string, CardLines] {
  if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string') return false;
  const card: unknown = entry[1];
  return (
    !!card &&
    typeof card === 'object' &&
    'time' in card &&
    typeof card.time === 'string' &&
    'rows' in card &&
    Array.isArray(card.rows) &&
    card.rows.every(
      (row: unknown) =>
        !!row &&
        typeof row === 'object' &&
        'url' in row &&
        typeof row.url === 'string' &&
        'label' in row &&
        typeof row.label === 'string' &&
        'icon' in row &&
        typeof row.icon === 'string' &&
        'text' in row &&
        typeof row.text === 'string' &&
        'warning' in row &&
        typeof row.warning === 'string',
    )
  );
}
let cards = new Map<string, CardLines>();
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
    if (!Array.isArray(result) || !result.every(isCard)) throw Error('Unreadable pull states');
    cards = new Map(result);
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
