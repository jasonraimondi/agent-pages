import type { DragEventHandler } from 'react';
import { GoButton } from '../shared/GoButton.tsx';
import { DismissButton } from './DismissButton.tsx';
import { MoveButton } from './MoveButton.tsx';
import type { SessionRowData } from './types.ts';

export function SessionRowView({
  s,
  isCurrent,
  start,
  end,
  waiting,
  where,
}: {
  s: SessionRowData;
  isCurrent: boolean;
  start: DragEventHandler<HTMLLIElement>;
  end: DragEventHandler<HTMLLIElement>;
  waiting: string;
  where: string;
}) {
  const { move, focus, dismiss } = s.links;
  const stays = 'Stays in Active until you submit the round';
  return (
    <li
      draggable={Boolean(move)}
      title={move ? undefined : stays}
      onDragStart={start}
      onDragEnd={end}
    >
      <div className="entry">
        <a href={'#' + s.id} draggable={false} aria-current={isCurrent ? 'page' : undefined}>
          {s.open ? <span className="waiting">{waiting}</span> : null}
          {s.topic}
          <div className="where">{where}</div>
          {s.unread?.late.length ? <div className="not-read">Answer not read</div> : null}
        </a>
        {move ? null : <div className="stays">{stays}</div>}
        {focus || move ? (
          <div className="row-actions">
            <GoButton link={focus} label={s.agentPane?.label ?? ''} body={{ session: s.id }} />
            {move ? <MoveButton s={s} /> : null}
          </div>
        ) : null}
      </div>
      {dismiss ? <DismissButton s={s} dismiss={dismiss} /> : null}
    </li>
  );
}
