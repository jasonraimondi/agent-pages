import type { AttachmentView } from '../../attach.ts';
import type { MouseEventHandler } from 'react';

type Chip = AttachmentView & {
  onClick?: MouseEventHandler<HTMLAnchorElement>;
  remove?: () => void;
};

export function AttachmentChipsView({ chips }: { chips: Chip[] }) {
  return (
    <div className="chips">
      {chips.map((a) => (
        <span className="chip" key={a.marker}>
          <a href={a.href} target="_blank" rel="noreferrer" onClick={a.onClick}>
            {a.kind === 'image' ? <img alt="" src={a.href} /> : null}
            <span>{a.marker}</span>
          </a>
          {a.remove ? (
            <button
              type="button"
              className="chip-remove"
              aria-label={`Remove ${a.marker}`}
              onClick={a.remove}
            >
              ×
            </button>
          ) : null}
        </span>
      ))}
    </div>
  );
}
