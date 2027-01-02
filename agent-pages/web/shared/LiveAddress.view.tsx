import type { Ref } from 'react';
import { CopyButton } from './CopyButton.tsx';

export function LiveAddressView({
  address,
  button,
}: {
  address: string;
  button: Ref<HTMLButtonElement>;
}) {
  return <CopyButton buttonRef={button} class="address" label={`Copy ${address}`} text={address} />;
}
