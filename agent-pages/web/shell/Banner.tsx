import { BannerView } from './Banner.view.tsx';
import type { Blocked } from './blocked.ts';

const WAITS_ON = {
  permission: 'Blocked on permission',
  question: 'Waiting on an answer',
  auth: 'Blocked on sign-in',
};
export const headline = ({ kind }: Blocked) => (kind && WAITS_ON[kind]) ?? 'Blocked';
export const nameOf = ({ terminal, agent }: Blocked) =>
  [terminal, agent].filter(Boolean).join(' ') || 'An agent';

function waited(since: number) {
  const minutes = Math.floor((Date.now() - since) / 60_000);
  if (minutes < 1) return 'waiting <1m';
  return minutes < 60
    ? `waiting ${minutes}m`
    : `waiting ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function Banner({ alerts }: { alerts: Blocked[] }) {
  return (
    <BannerView
      rows={alerts.map((alert) => ({
        alert,
        headline: headline(alert),
        label: nameOf(alert),
        waited: waited(alert.since),
      }))}
    />
  );
}
