// To which vendors the files of a tenant may go. The user says yes once for each tenant and vendor.
import { join } from 'node:path';
import { isRecord } from '../http.mts';
import { home, readJson, writeJson } from '../store.mts';
import type { Vendor } from './table.mts';

/** Where the yes of the user stands. */
type Yes = { desk: string; submission: number; at: string };

const yesPath = () => join(home(), 'vendors.json');

function readAll(): Record<string, Record<string, unknown>> {
  const saved = readJson(yesPath());
  return isRecord(saved) ? Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]))) : {};
}

export const hasYes = (tenant: string, vendor: Vendor): boolean => isRecord(readAll()[tenant]?.[vendor]);

export function saveYes(tenant: string, vendor: Vendor, yes: Yes): void {
  const all = readAll();
  writeJson(yesPath(), { ...all, [tenant]: { ...all[tenant], [vendor]: yes } }, 0o600);
}
