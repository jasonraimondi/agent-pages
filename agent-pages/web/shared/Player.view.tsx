import type { Ref } from 'react';

export function PlayerView({ place }: { place: Ref<HTMLDivElement> }) {
  return <div ref={place}></div>;
}
