import { join } from 'node:path';
import { InputError, isRecord } from '../../http.ts';
import { home, readJson, readSaved, writeJson } from '../../store.ts';
import { isRunning, runsOf } from './runs.ts';
import { BUILDERS, isBuild, MOST_ON_A_PLAN } from './table.ts';

const USUAL = 3;
/** More would find no place on the plans that build. */
export const MOST_BUILDERS = MOST_ON_A_PLAN * BUILDERS.length;

const buildersPath = () => join(home(), 'builders.json');

const isNumber = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= MOST_BUILDERS;

/** How many tasks of a brief may be in work at once in a tenant, while "Work in parallel" is on. */
export function buildersOf(tenant: string): number {
  const all = readJson(buildersPath());
  const chosen = isRecord(all) ? all[tenant] : undefined;
  return isNumber(chosen) ? chosen : USUAL;
}

export function chooseBuilders(tenant: string, builders: unknown): void {
  if (!isNumber(builders)) {
    throw new InputError(`builders has to be a whole number from 1 to ${MOST_BUILDERS}`);
  }
  const all = readSaved(buildersPath(), isRecord) ?? {};
  writeJson(buildersPath(), { ...all, [tenant]: builders }, 0o600);
}

/** The tasks of a desk on which helpers work, and none of them builds. */
export function tasksOnlyRead(dir: string): string[] {
  const running = runsOf(dir).filter(isRunning);
  const built = new Set(running.filter(({ kind }) => isBuild(kind)).map(({ task }) => task));
  return [...new Set(running.map(({ task }) => task))].filter((task) => !built.has(task));
}
