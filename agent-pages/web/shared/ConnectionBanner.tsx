import { useEffect, useRef } from 'react';
import type { Status } from './events.ts';
import { ConnectionBannerView } from './ConnectionBanner.view.tsx';

type Props = { status: Status; hasContent: boolean; isUnsaved: boolean; updateAvailable: boolean };

const offlineLine = (hasContent: boolean, isUnsaved: boolean) =>
  isUnsaved
    ? 'Offline. Keep this page open to save your changes.'
    : hasContent
      ? 'Offline. You can go on reading and answering.'
      : 'Offline.';

/** Shows connection status when offline/reconnecting and an update prompt when assets changed while dirty. */
export function ConnectionBanner({ status, hasContent, isUnsaved, updateAvailable }: Props) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // What sticks to the top of the page has to stop below these lines.
    const observer = new ResizeObserver(() => {
      document.documentElement.style.setProperty(
        '--banners-h',
        `${host.current?.offsetHeight ?? 0}px`,
      );
    });
    if (host.current) observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  const conn =
    status === 'offline'
      ? offlineLine(hasContent, isUnsaved)
      : status === 'reconnecting'
        ? 'Reconnecting to server…'
        : null;
  return (
    <ConnectionBannerView
      host={host}
      conn={conn}
      updateAvailable={updateAvailable}
      onReload={() => location.reload()}
    />
  );
}
