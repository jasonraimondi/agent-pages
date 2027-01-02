import { useRef, useLayoutEffect } from 'react';
import { LiveAddressView } from './LiveAddress.view.tsx';

export function LiveAddress({ address }: { address: string }) {
  const button = useRef<HTMLButtonElement>(null);
  // The end of a session must not send a user of a keyboard or a screen reader back to the top of the page.
  useLayoutEffect(
    () => () => {
      if (!button.current || document.activeElement !== button.current) return;
      const next =
        button.current.closest('.pane, li')?.querySelector<HTMLElement>('.go') ??
        button.current.closest('details')?.querySelector('summary');
      next?.focus({ preventScroll: true });
    },
    [],
  );
  return <LiveAddressView address={address} button={button} />;
}
