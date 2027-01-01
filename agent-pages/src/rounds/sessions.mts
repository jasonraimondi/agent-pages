import { join } from 'node:path';
import * as Effect from 'effect/Effect';
import type { AgentPane } from '../../hosts.mts';
import { type DamagedFile, ensureHomeDir, home, readSaved } from '../../store.mts';
import { onDisk } from '../files.mts';
import { replaceJson } from './files.mts';

export const GROUPS = ['active', 'done'] as const;
type Group = (typeof GROUPS)[number];

export type Session = {
  id: string;
  dir: string;
  topic: string;
  cwd: string;
  repo: string | null;
  branch: string | null;
  /** The tenant of the first round. Only a session from an older version whose folder is gone lacks it. */
  tenant?: string;
  agentPane: AgentPane | null;
  updated: number;
  /** Set by `grill-page done`; a new round clears it. */
  done?: { handoff: string | null; at: number } | null;
  /** Where the user moved the session on the page. Unset, it follows `done`. An open round overrides it. */
  group?: Group;
};

export function groupOf(s: Session, open: boolean): Group {
  if (open) return 'active';
  // Older session files can hold a group that no longer exists.
  return GROUPS.find((g) => g === s.group) ?? (s.done ? 'done' : 'active');
}

const sessionsPath = () => join(home(), 'sessions.json');

export const readSessions = Effect.try({
  try: (): Session[] => readSaved(sessionsPath(), Array.isArray) ?? [],
  catch: (err) => err as DamagedFile,
});

const writeSessions = Effect.fnUntraced(function* (sessions: Session[]) {
  yield* onDisk(ensureHomeDir);
  yield* replaceJson(sessionsPath(), sessions);
});

export const changeSessions = (change: (sessions: Session[]) => Session[]) =>
  Effect.flatMap(readSessions, (sessions) => writeSessions(change(sessions)));

export const changeSession = (id: string, changes: Partial<Session>) =>
  changeSessions((sessions) => sessions.map((s) => (s.id === id ? { ...s, ...changes } : s)));
