import type { Ref } from 'react';

type Props = {
  label: string;
  name?: string;
  className?: string;
  buttonRef?: Ref<HTMLButtonElement>;
  result: string | null;
  onCopy: () => void;
};

export function CopyButtonView({ label, name, className, buttonRef, result, onCopy }: Props) {
  return (
    <>
      <button
        ref={buttonRef}
        className={className}
        data-label={label}
        type="button"
        aria-label={name}
        onClick={onCopy}
      >
        <span>{result ?? label}</span>
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {result ?? ''}
      </span>
    </>
  );
}
