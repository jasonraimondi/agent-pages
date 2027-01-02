import type { Bar } from './Usage.tsx';

export function UsageView({ bars }: { bars: Bar[] }) {
  return (
    <div className="usage">
      {bars.map(({ name, fullest, date, fetched, rows }) => {
        const id = 'usage-' + name.replaceAll(' ', '-');
        const used = fullest === null ? 'Unknown' : fullest + '% used';
        return (
          <div key={id}>
            <button
              type="button"
              popoverTarget={id}
              aria-label={[name, used, date && 'read ' + date].filter(Boolean).join(', ')}
            >
              {name}
              <span>
                {!date && (
                  <span className="usage-track" aria-hidden="true">
                    <span style={{ width: Math.min(100, fullest ?? 0) + '%' }} />
                  </span>
                )}
                {fullest === null ? '?' : fullest + '%'}
                {date && <time>{date}</time>}
              </span>
            </button>
            <div id={id} popover="auto">
              <strong>{name}</strong> · {used}
              <dl>
                {rows.map(({ label, left, reset }) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{left}</dd>
                    <dd>{reset}</dd>
                  </div>
                ))}
              </dl>
              Fetched {fetched}
            </div>
          </div>
        );
      })}
    </div>
  );
}
