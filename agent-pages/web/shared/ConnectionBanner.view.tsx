import type { Ref } from 'react';

type Props = {
  host: Ref<HTMLDivElement>;
  conn: string | null;
  updateAvailable: boolean;
  onReload: () => void;
};

export function ConnectionBannerView({ host, conn, updateAvailable, onReload }: Props) {
  return (
    <div className="app-banners" ref={host}>
      {conn ? (
        <div className="conn-banner" role="status">
          {conn}
        </div>
      ) : null}
      {updateAvailable ? (
        <div className="update-banner" role="status">
          <span>Update available</span>
          <button type="button" onClick={onReload}>
            Reload
          </button>
        </div>
      ) : null}
    </div>
  );
}
