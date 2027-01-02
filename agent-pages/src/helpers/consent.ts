import { join } from 'node:path';
import { isRecord } from '../../http.ts';
import { home, readJson, readSaved, writeJson } from '../../store.ts';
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

/** Fails for a submission that the user sent before he took his yes back, or an EA could store the old yes again. */
export function saveYes(tenant: string, vendor: Vendor, yes: Yes, sentAt: string): void {
  const all = readSaved(yesPath(), isRecord) ?? {};
  const given = recordAt(all, tenant);
  const { [vendor]: takenBack } = recordAt(given, 'takenBack');
  if (typeof takenBack === 'string' && Date.parse(sentAt) <= Date.parse(takenBack)) {
    throw new Error(
      `the user took his yes for ${vendor} back at ${takenBack}, after submission ${yes.submission}. Only a yes that he sends after that counts`,
    );
  }
  writeJson(yesPath(), { ...all, [tenant]: { ...given, [vendor]: yes } }, 0o600);
}

export function takeYesBack(tenant: string, vendor: Vendor): void {
  const all = readSaved(yesPath(), isRecord) ?? {};
  const { [vendor]: yes, ...given } = recordAt(all, tenant);
  if (!yes) return;
  const takenBack = { ...recordAt(given, 'takenBack'), [vendor]: new Date().toISOString() };
  writeJson(yesPath(), { ...all, [tenant]: { ...given, takenBack } }, 0o600);
}
