import { AddressButton } from '../shared/AddressButton.tsx';
import { GoButton } from '../shared/GoButton.tsx';
import type { Blocked } from './blocked.ts';

type Row = { alert: Blocked; headline: string; label: string; waited: string };
export function BannerView({ rows }: { rows: Row[] }) {
  return (
    <ul role="list">
      {rows.map(({ alert, headline, label, waited }) => (
        <li key={alert.id} data-kind={alert.kind}>
          <strong>{headline}</strong>
          <span className="who">
            {alert.terminal && (
              <>
                <b>{alert.terminal}</b>
                <AddressButton address={alert.address} place={undefined} />
              </>
            )}{' '}
            {alert.agent}{' '}
            {alert.tenantName && (
              <span className="where">
                in{' '}
                {alert.tenantHref ? (
                  <a href={alert.tenantHref}>{alert.tenantName}</a>
                ) : (
                  alert.tenantName
                )}
              </span>
            )}
          </span>
          <span className="waited">{waited}</span>
          {alert.summary && <code>{alert.summary}</code>}
          <GoButton link={alert.links.focus} label={label} body={{ id: alert.id }} />
        </li>
      ))}
    </ul>
  );
}
