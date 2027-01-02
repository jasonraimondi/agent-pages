import type { CSSProperties } from 'react';
import { Icon } from './Icon.tsx';
import type { Circle } from './Circles.tsx';
const HOME = 'M2 7.6 8 2.2l6 5.4M3.7 6.4v7.4h8.6V6.4M6.6 13.8V9.7h2.8v4.1';

type Props = { circles: Circle[]; canReorder: boolean; draggedKey: string | null };
export function CirclesView({ circles, canReorder, draggedKey }: Props) {
  return (
    <>
      <a href="/" title="All open briefs and grills" aria-label="All open briefs and grills">
        <Icon d={HOME} />
        <span className="name">All open briefs and grills</span>
      </a>
      {circles.map((c) => {
        const style: CSSProperties & { '--chroma-hue': string } = { '--chroma-hue': c.hue };
        return (
          <a
            key={c.key}
            href={c.href}
            title={c.title}
            data-tenant={c.key}
            data-work={c.work}
            draggable={canReorder ? false : undefined}
            className={draggedKey === c.key ? 'drag-slot' : undefined}
            aria-current={c.current || undefined}
            aria-label={c.label}
            aria-keyshortcuts={
              canReorder ? 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight' : undefined
            }
          >
            <span className="circle" style={style}>
              {c.initials}
            </span>
            {c.waiting > 0 && <span className="n">{c.waiting}</span>}
            {c.blocked > 0 && <span className="blocked">{c.blocked}</span>}
            <span className="name">{c.name}</span>
          </a>
        );
      })}
    </>
  );
}
