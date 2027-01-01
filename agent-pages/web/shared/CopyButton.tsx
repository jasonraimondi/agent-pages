import { copyText } from '../shell/clipboard.ts';
import { useEffect, useState, useRef, type Ref } from 'react';
import { CopyButtonView } from './CopyButton.view.tsx';

type Types = Record<string, string> & { 'text/plain': string };
type Props = {
  label: string;
  name?: string;
  class?: string;
  buttonRef?: Ref<HTMLButtonElement>;
} & (
  | { text: string; types?: Types; getTypes?: never }
  | { getTypes: () => Types; text?: never; types?: never }
);

/** Copies `text`, or `types` / lazy `getTypes`, the same content for each type a paste may ask for. */
export function CopyButton({
  label,
  text,
  types,
  getTypes,
  name,
  class: className,
  buttonRef,
}: Props) {
  const [result, setResult] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    clearTimeout(timer.current);
    try {
      if (getTypes) {
        const resolved = getTypes();
        await copyText(resolved['text/plain'], resolved);
      } else await copyText(text, types);
      setResult('Copied');
    } catch (err) {
      setResult('Failed: ' + (err instanceof Error ? err.message : String(err)));
    }
    timer.current = setTimeout(() => setResult(null), 2000);
  }
  return (
    <CopyButtonView
      label={label}
      name={name}
      className={className}
      buttonRef={buttonRef}
      result={result}
      onCopy={copy}
    />
  );
}
