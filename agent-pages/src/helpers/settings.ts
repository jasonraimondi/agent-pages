import type { Link } from '../../server.ts';
import { InputError } from '../../http.ts';
import { buildersOf, MOST_BUILDERS } from './builders.ts';
import { hasYes, takeYesBack, yesSince } from './consent.ts';
import { VENDORS } from './table.ts';

/** What the settings show of the helpers of a tenant. `at` is where its API is. Only his EA stores a yes, so none has a link here. */
export const helperSettings = (tenant: string, at: string) => ({
  builders: buildersOf(tenant),
  most: MOST_BUILDERS,
  vendors: VENDORS.map((vendor) => {
    const isAllowed = hasYes(tenant, vendor);
    const since = yesSince(tenant, vendor);
    const takeBack: Link = { href: `${at}/take-back`, method: 'POST' };
    return { vendor, isAllowed, ...(since && { since }), links: isAllowed ? { takeBack } : {} };
  }),
  links: { choose: { href: at, method: 'POST' } satisfies Link },
});

export function takeBackFrom(tenant: string, named: unknown) {
  const vendor = VENDORS.find((one) => one === named);
  if (!vendor) throw new InputError(`vendor is one of ${VENDORS.join(', ')}`);
  return takeYesBack(tenant, vendor);
}
