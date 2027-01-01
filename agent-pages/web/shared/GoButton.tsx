import type { Link } from '../../server.ts';
import { useEffect, useState, useRef } from 'react';
import { follow } from './requests.ts';
import { GoButtonView } from './GoButton.view.tsx';

/** Brings the user back to the agent's terminal pane. */
export function GoButton({
  link,
  label,
  body = {},
}: {
  link?: Link;
  label: string;
  body?: object;
}) {
  const [result, setResult] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!link) return null;
  const go = async () => {
    clearTimeout(timer.current);
    try {
      const reply = await follow(link, body);
      if (reply && typeof reply === 'object' && 'result' in reply && reply.result === 'gone')
        setResult('That pane is gone');
    } catch (err) {
      setResult('Failed: ' + (err instanceof Error ? err.message : String(err)));
    }
    timer.current = setTimeout(() => setResult(null), 4000);
  };
  return <GoButtonView label={label} result={result} onGo={go} />;
}
