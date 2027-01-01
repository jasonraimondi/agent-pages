import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { isRecord } from '../../http.mts';
import { shown } from './desks.mts';

export function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

export const notebook = () =>
  process.env.AI_NOTEBOOK_PATH ? realOrNull(process.env.AI_NOTEBOOK_PATH) : null;

export function isWithin(path: string, parent: string): boolean {
  const rel = relative(parent, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`));
}

/** Whether Claude Code would start in `folder` without its trust dialog. It takes the trust of a folder above, but never that of the home folder. */
export function isTrusted(folder: string, home = homedir()): boolean {
  let projects: unknown;
  try {
    const saved = JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8'));
    projects = (saved as { projects?: unknown }).projects;
  } catch {
    return false;
  }
  if (!isRecord(projects)) return false;
  const realHome = realOrNull(home);
  for (let at = folder; at !== realHome; at = dirname(at)) {
    const known = projects[at];
    if (isRecord(known) && known.hasTrustDialogAccepted === true) return true;
    if (at === dirname(at)) break;
  }
  return false;
}

/** Why the page may hold no work for a tenant, or null when it may. */
export function unfit(tenant: string): string | null {
  const folder = realOrNull(tenant);
  if (!folder || !statSync(folder).isDirectory()) return `the folder ${shown(tenant)} is gone.`;
  const home = realOrNull(homedir());
  if (!home || isWithin(home, folder)) return 'it would run in your home folder.';
  const notes = notebook();
  if (!notes) return 'this server does not know where your notebook is ($AI_NOTEBOOK_PATH).';
  if (isWithin(folder, notes)) return 'it would run in your notebook.';
  return null;
}

/** Why the page cannot start an EA for a tenant, or null when it can. */
export function refusalOf(tenant: string | undefined): string | null {
  if (!tenant) return 'this brief does not say which repository it is for.';
  const why = unfit(tenant);
  if (why) return why;
  if (isTrusted(realpathSync(tenant))) return null;
  return `Claude Code does not trust ${shown(tenant)} yet. Open Claude Code in that folder on your Mac once and accept its question, so that an EA can start there.`;
}
