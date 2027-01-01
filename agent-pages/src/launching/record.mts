import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../../http.mts';
import { home, readJson, writeJson } from '../../store.mts';

/** What the server keeps in a desk about the last EA that it started there. */
export type Launch = {
  at: string;
  terminal?: string;
  /** When it was first seen to wait for messages. */
  upAt?: string;
  error?: string;
  askedAt?: string;
  closedAt?: string;
};

const launchPath = (dir: string) => join(dir, 'ea.json');
/** The request to end, until a `wait` takes it. */
export const askPath = (dir: string) => join(dir, 'close.json');
/** The request to end that a `wait` took. */
export const toldPath = (dir: string) => join(dir, 'close.told.json');
const isOwnFile = (name: string) =>
  ['ea.json', 'close.json', 'close.told.json'].includes(name) || name.startsWith('handover.');

/** What `ea.json` holds, or null when it is missing or damaged. */
export function readLaunch(dir: string): Launch | null {
  const saved = readJson(launchPath(dir));
  return isRecord(saved) && typeof saved.at === 'string' && Number.isFinite(Date.parse(saved.at))
    ? (saved as Launch)
    : null;
}

export const writeLaunch = (dir: string, launch: Launch) => writeJson(launchPath(dir), launch);

const closesOldPath = () => join(home(), 'close-old.json');

/** Whether the server also ends an old EA that it did not start, on every desk. */
export function closesOld(): boolean {
  const saved = readJson(closesOldPath());
  return isRecord(saved) && saved.on === true;
}
export const setClosesOld = (on: boolean) => writeJson(closesOldPath(), { on }, 0o600);

/** When something last changed on a desk, whoever did it, in milliseconds. */
export function lastChange(
  dir: string,
  folders = ['', 'briefs', 'submissions', 'attachments'],
): number {
  const times = folders.flatMap((folder) => {
    const path = join(dir, folder);
    if (!existsSync(path)) return [];
    return readdirSync(path, { withFileTypes: true })
      .filter((f) => f.isFile() && !(folder === '' && isOwnFile(f.name)))
      .map((f) => statSync(join(path, f.name), { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
  });
  return Math.max(0, ...times);
}
