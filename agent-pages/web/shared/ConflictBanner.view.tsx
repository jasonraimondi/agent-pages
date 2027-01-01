import type { ConflictProps } from './ConflictBanner.tsx';

type Props = ConflictProps & { long: boolean; summary: string };

export function ConflictBannerView({
  name,
  newer,
  long,
  summary,
  onKeepMine,
  onTakeTheirs,
  takeLabel = 'Take theirs',
}: Props) {
  return (
    <div
      className="conflict"
      role="group"
      tabIndex={-1}
      data-name={name}
      aria-label={`${name}, not saved. Another page has a newer answer`}
    >
      {long ? (
        <details key="long" className="newer">
          <summary>{summary}</summary>
          {newer}
        </details>
      ) : (
        <div key="short" className="newer">
          {summary}
        </div>
      )}
      <button type="button" onClick={onKeepMine}>
        Keep mine
      </button>
      <button type="button" onClick={onTakeTheirs}>
        {takeLabel}
      </button>
    </div>
  );
}
