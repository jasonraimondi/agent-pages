import { useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { ViewerView } from './Viewer.view.tsx';

export type Kind = 'image' | 'video' | 'audio';
export type Size = Pick<HTMLImageElement, 'naturalWidth' | 'naturalHeight'>;
type Props = {
  kind: Kind;
  href: string;
  label: string;
  closeViewer: () => void;
  thumbnail: Size | null;
};

/** One picture, video or sound over the whole page. Its `thumbnail` tells the size of a picture before the file is here. */
export function Viewer({ kind, href, label, thumbnail, closeViewer }: Props) {
  const [size, setSize] = useState(thumbnail);
  const [isBroken, setBroken] = useState(false);
  const fail = () => setBroken(true);
  const pressed = useRef<EventTarget>(null);
  const notePress = (e: PointerEvent) => {
    pressed.current = e.target;
    // A press on selected content would drag the selection, and never become a click.
    getSelection()?.removeAllRanges();
  };
  // The click of a press that ends on another element goes to the parent of both. The second click of a double click belongs to the link that opened this.
  const closeBeside = ({ currentTarget: stage, clientX, clientY, detail }: MouseEvent) => {
    if (
      pressed.current === stage &&
      document.elementFromPoint(clientX, clientY) === stage &&
      detail < 2
    )
      closeViewer();
  };
  return (
    <ViewerView
      kind={kind}
      href={href}
      label={label}
      size={size}
      isBroken={isBroken}
      onLoad={setSize}
      onError={fail}
      onClose={closeViewer}
      onPress={notePress}
      onClick={closeBeside}
    />
  );
}
