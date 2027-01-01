import { render } from '../shared/render.tsx';
import { follow } from '../shared/requests.ts';
import { unansweredIn } from './cards.ts';
import { SessionRow } from './SessionRow.tsx';
import { refresh } from './sessions.ts';
import { isOpen, state } from './state.ts';
import type { Group, SessionRowData } from './types.ts';

export const GROUP_NAMES = { active: 'Active', done: 'Done' };
export const waitingLabel = (s: SessionRowData) =>
  s.unanswered ? `${s.unanswered} to answer` : 'Ready to submit';

export function moveTo({ id, links }: SessionRowData, group: Group) {
  if (!links.move) return;
  state.sessions = state.sessions.map((s) => (s.id === id ? { ...s, group } : s));
  follow(links.move, { session: id, group }).catch(refresh);
}

const nav = document.getElementById('drawer')!;
const toggle = document.getElementById('drawer-toggle')!;

export function drawSessions() {
  // Moving the row under the pointer would cancel the drag; dragend draws again.
  if (state.dragged) return;
  const session = state.sessions.find((s) => s.id === state.current);
  const round = state.shown?.rounds.find(isOpen);
  if (session?.open && round) session.unanswered = unansweredIn(round).length;
  const waiting = state.sessions.filter((s) => s.open).length;
  document.title = waiting ? `(${waiting}) Grills` : 'Grills';
  for (const zone of nav.querySelectorAll<HTMLElement>('[data-group]')) {
    const { group } = zone.dataset;
    if (group !== 'active' && group !== 'done') continue;
    const rows = state.sessions.filter((s) => s.group === group);
    render(
      rows.map((s) => <SessionRow key={s.id} s={s} />),
      zone.querySelector('ul'),
    );
    render(
      <>
        {GROUP_NAMES[group]} <span className="count">{rows.length}</span>
      </>,
      zone.querySelector('.group-name'),
    );
  }

  toggle.querySelector('.current')!.textContent = session?.topic ?? 'Sessions';
  const badge = toggle.querySelector<HTMLElement>('.waiting')!;
  badge.hidden = !session?.open;
  badge.textContent = session?.open ? waitingLabel(session) : '';
  // Without this the button's name is only the session, and nothing says that it opens the list.
  if (session)
    toggle.setAttribute(
      'aria-label',
      ['Sessions: ' + session.topic, badge.textContent].filter(Boolean).join(', '),
    );
  else toggle.removeAttribute('aria-label');
}

export function markDropTarget(zone: Element | null) {
  nav.querySelector('.drop-target')?.classList.remove('drop-target');
  zone?.classList.add('drop-target');
}

function dropZone(e: DragEvent) {
  const zone = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-group]') : null;
  return state.dragged && zone && zone.dataset.group !== state.dragged.group ? zone : null;
}

nav.addEventListener('dragover', (e) => {
  const zone = dropZone(e);
  markDropTarget(zone);
  if (zone) e.preventDefault();
});
nav.addEventListener('dragleave', (e) => {
  if (!(e.relatedTarget instanceof Node) || !nav.contains(e.relatedTarget)) markDropTarget(null);
});
nav.addEventListener('drop', (e) => {
  const group = dropZone(e)?.dataset.group;
  if (!state.dragged || (group !== 'active' && group !== 'done')) return;
  e.preventDefault();
  moveTo(state.dragged, group);
});
