import { LiveAddress } from './LiveAddress.tsx';

/**
 * Copies the address of a session on a phone, where no link can lead to it in the Herdr app. Without an `address`, the
 * session does not run, and `place` keeps the room of its button, so that nothing the user is about to tap moves.
 */
export function AddressButton({ address, place }: { address?: string; place?: string }) {
  if (address) return <LiveAddress key={address} address={address} />;
  return place ? (
    <button className="address" data-label={`Copy ${place}`} type="button" disabled>
      <span>{`Copy ${place}`}</span>
    </button>
  ) : null;
}
