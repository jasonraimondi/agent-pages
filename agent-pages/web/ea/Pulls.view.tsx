import type { lines } from '../../src/pulls/pulls.ts';
export function PullsView({ card }: { card?: ReturnType<typeof lines> }) {
  if (!card?.time) return null;
  return (
    <div className="pulls">
      {card.rows.map((row) => (
        <div key={row.url}>
          {row.url ? (
            <a href={row.url} target="_blank" rel="noopener noreferrer">
              {row.label}
            </a>
          ) : null}{' '}
          {row.icon} {row.text}
          {row.warning ? <p className="unproven">{row.warning}</p> : null}
        </div>
      ))}
      <small>{card.time}</small>
    </div>
  );
}
