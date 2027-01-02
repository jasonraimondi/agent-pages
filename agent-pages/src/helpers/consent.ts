import { join } from 'node:path';
import { isRecord } from '../../http.ts';
import { home, readJson, readSaved, writeJson } from '../../store.ts';
import type { Vendor } from './table.ts';

/** Where the yes of the user stands. */
type Yes = { desk: string; submission: number; at: string };

const yesPath = () => join(home(), 'vendors.json');

const yesOf = (all: unknown, tenant: string) => {
  const given = isRecord(all) ? all[tenant] : undefined;
  return isRecord(given) ? given : {};
};

/** Whether the user said that the files of a tenant may go to a vendor. */
export const hasYes = (tenant: string, vendor: Vendor): boolean =>
  isRecord(yesOf(readJson(yesPath()), tenant)[vendor]);

export function saveYes(tenant: string, vendor: Vendor, yes: Yes): void {
  const all = readSaved(yesPath(), isRecord) ?? {};
  writeJson(yesPath(), { ...all, [tenant]: { ...yesOf(all, tenant), [vendor]: yes } }, 0o600);
}
