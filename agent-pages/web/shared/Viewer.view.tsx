import type { CSSProperties, MouseEventHandler, PointerEventHandler } from 'react';
import type { Kind, Size } from './Viewer.tsx';

type Props = {
  kind: Kind;
  href: string;
  label: string;
  size: Size | null;
  isBroken: boolean;
  onLoad: (size: Size) => void;
  onError: () => void;
  onClose: () => void;
  onPress: PointerEventHandler;
  onClick: MouseEventHandler;
};

export function ViewerView({
  kind: Media,
  href,
  label,
  size,
  isBroken,
  onLoad,
  onError,
  onClose,
  onPress,
  onClick,
}: Props) {
  const dimensions: CSSProperties & { '--w'?: number; '--h'?: number } = size?.naturalWidth
    ? { '--w': size.naturalWidth, '--h': size.naturalHeight }
    : {};
  return (
    <>
      <div className="bar">
        <p>{label}</p>
        <a href={href} target="_blank" rel="noreferrer">
          Open the raw file
        </a>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <div
        className="stage"
        tabIndex={Media === 'image' ? 0 : undefined}
        onPointerDownCapture={onPress}
        onClick={onClick}
      >
        {isBroken ? (
          <p role="alert">This file did not load.</p>
        ) : Media === 'image' ? (
          <img
            src={href}
            alt={label}
            style={dimensions}
            onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
              onLoad({ naturalWidth, naturalHeight })
            }
            onError={onError}
          />
        ) : (
          <Media
            src={href}
            controls
            preload="metadata"
            playsInline
            aria-label={label}
            onError={onError}
          />
        )}
      </div>
    </>
  );
}
