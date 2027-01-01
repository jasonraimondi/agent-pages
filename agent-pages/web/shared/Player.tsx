import { useLayoutEffect, useRef } from 'react';
import { taken, pauseHidden } from './players.ts';
import { PlayerView } from './Player.view.tsx';

type Props = {
  item: string;
  kind: 'audio' | 'video';
  file: { href: string; width?: number; height?: number };
  label: string;
};

/**
 * A sound or video with the controls of the browser. A drawing can give an item new elements, and one player would then
 * stop and another start over. A browser stops a player only when it is still off the page after the drawing, so the new
 * elements take the old player. Two items can show the same file, so each takes back its own.
 */
export function Player({ item, kind, file, label }: Props) {
  const place = useRef<HTMLDivElement>(null);
  const player = useRef<HTMLMediaElement>(null);
  useLayoutEffect(() => {
    const key = `${item} ${file.href}`;
    const own =
      taken.get(key) ??
      Object.assign(document.createElement(kind), {
        controls: true,
        preload: 'metadata',
        playsInline: true,
        src: file.href,
        ...(file.width && { width: file.width, height: file.height }),
      });
    taken.delete(key);
    player.current = own;
    place.current?.append(own);
    return () => {
      taken.set(key, own);
      queueMicrotask(() => taken.delete(key));
    };
  }, []);
  useLayoutEffect(() => {
    if (player.current) player.current.ariaLabel = label;
    pauseHidden();
  });
  return <PlayerView place={place} />;
}
