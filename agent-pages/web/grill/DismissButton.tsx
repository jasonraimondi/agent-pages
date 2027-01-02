import { useEffect, useRef, useState } from 'react';
import type { Link } from '../../server.ts';
import { follow } from '../shared/requests.ts';
import { refresh } from './sessions.ts';
import type { SessionRowData } from './types.ts';
import { DismissButtonView } from './DismissButton.view.tsx';

export function DismissButton({ s, dismiss }: { s: SessionRowData; dismiss: Link }) {
  const [confirming, setConfirming] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  function onClick() {
    clearTimeout(timer.current);
    if (confirming) {
      setConfirming(false);
      follow(dismiss, { session: s.id }).catch(refresh);
      return;
    }
    setConfirming(true);
    timer.current = setTimeout(() => setConfirming(false), 4000);
  }
  return <DismissButtonView confirming={confirming} topic={s.topic} onClick={onClick} />;
}
