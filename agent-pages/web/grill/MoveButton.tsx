import { draw } from './draw.tsx';
import { GROUP_NAMES, moveTo } from './shelf.tsx';
import type { SessionRowData } from './types.ts';
import { MoveButtonView } from './MoveButton.view.tsx';

/** The way to move a session without a drag, which a finger cannot do. */
export function MoveButton({ s }: { s: SessionRowData }) {
  const group = s.group === 'active' ? 'done' : 'active';
  const label = `Move to ${GROUP_NAMES[group]}`;
  function move() {
    moveTo(s, group);
    draw();
    // The row is a new one, so focus follows the session to its new group, or to the heading of a closed shelf.
    const link = document.querySelector<HTMLAnchorElement>(`#drawer a[href="#${s.id}"]`);
    const shelf = link?.closest('details:not([open])');
    (shelf ? shelf.querySelector('summary') : link)?.focus();
  }
  return <MoveButtonView label={label} topic={s.topic} move={move} />;
}
