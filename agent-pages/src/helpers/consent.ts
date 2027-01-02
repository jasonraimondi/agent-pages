import { join } from 'node:path';
import { isRecord } from '../../http.ts';
import { home, readJson, readSaved, writeJson } from '../../store.ts';
import { withHelpersLock } from './runs.ts';
import type { Vendor } from './table.ts';

/** Where the yes of the user stands. */
type Yes = { desk: string; submission: number; at: string };

const yesPath = () => join(home(), 'vendors.json');

const recordAt = (all: unknown, key: string) => {
  const found = isRecord(all) ? all[key] : undefined;
  return isRecord(found) ? found : {};
};

/** Whether the user said that the files of a tenant may go to a vendor. */
export const hasYes = (tenant: string, vendor: Vendor): boolean =>
  isRecord(recordAt(readJson(yesPath()), tenant)[vendor]);

/** When a yes that stands was stored. */
export function yesSince(tenant: string, vendor: Vendor): string | undefined {
  const { at } = recordAt(recordAt(readJson(yesPath()), tenant), vendor);
  return typeof at === 'string' ? at : undefined;
}

/** Fails unless the user sent the submission after he last took this yes back, or an EA could store the old yes again. */
export const saveYes = (tenant: string, vendor: Vendor, yes: Yes, sentAt: string) =>
  withHelpersLock(() => {
    const all = readSaved(yesPath(), isRecord) ?? {};
    const given = recordAt(all, tenant);
    const { [vendor]: takenBack } = recordAt(given, 'takenBack');
    const backAt = typeof takenBack === 'string' ? takenBack : 'an unknown time';
    // A time that cannot be read is NaN, which is later than nothing.
    if (takenBack !== undefined && !(Date.parse(sentAt) > Date.parse(backAt))) {
      throw new Error(
        `the user took his yes for ${vendor} back at ${backAt}, and submission ${yes.submission} is not from after that. Only a yes that he sends later counts`,
      );
    }
    writeJson(yesPath(), { ...all, [tenant]: { ...given, [vendor]: yes } }, 0o600);
  });

/** Keeps the time also when no yes stands, because his EA can have one that it has not stored yet. */
export const takeYesBack = (tenant: string, vendor: Vendor) =>
  withHelpersLock(() => {
    const all = readSaved(yesPath(), isRecord) ?? {};
    const { [vendor]: _, ...given } = recordAt(all, tenant);
    const takenBack = { ...recordAt(given, 'takenBack'), [vendor]: new Date().toISOString() };
    writeJson(yesPath(), { ...all, [tenant]: { ...given, takenBack } }, 0o600);
  });
