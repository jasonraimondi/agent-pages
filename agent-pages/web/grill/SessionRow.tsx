import type { DragEvent } from 'react';
import { draw } from './draw.tsx';
import { markDropTarget, waitingLabel } from './shelf.tsx';
import { state } from './state.ts';
import type { SessionRowData } from './types.ts';
import { SessionRowView } from './SessionRow.view.tsx';

export function SessionRow({ s }: { s: SessionRowData }) {
  function start(e: DragEvent<HTMLLIElement>) {
    state.dragged = s;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-grill-session', s.id);
    e.currentTarget.classList.add('dragging');
  }
  function end(e: DragEvent<HTMLLIElement>) {
    state.dragged = null;
    e.currentTarget.classList.remove('dragging');
    markDropTarget(null);
    draw();
  }
  return (
    <SessionRowView
      s={s}
      isCurrent={s.id === state.current}
      start={start}
      end={end}
      waiting={s.open ? waitingLabel(s) : ''}
      where={[(s.repo ?? s.cwd).split('/').pop(), s.branch, s.agentPane?.label]
        .filter(Boolean)
        .join(' · ')}
    />
  );
}
