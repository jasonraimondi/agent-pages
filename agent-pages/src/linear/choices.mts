import { join } from 'node:path';
import { isRecord } from '../../http.mts';
import { home, readJson, readSaved, writeJson } from '../../store.mts';
import { isTeam, type Team } from './tickets.mts';

/** `isLocal` says that the tickets of the tenant are files on this Mac, and is left out for the others. */
export type Choice = { on: boolean; isLocal?: true; teams: Team[] };

const choicesPath = () => join(home(), 'linear.json');

export function readChoices(saved = readJson(choicesPath())): Record<string, Choice> {
  if (!isRecord(saved)) return {};
  return Object.fromEntries(
    Object.entries(saved).flatMap(([key, choice]) =>
      isRecord(choice) ? [[key, parseChoice(choice)]] : [],
    ),
  );
}

const parseChoice = ({ on, isLocal, teams }: Record<string, unknown>): Choice => ({
  on: on === true,
  ...(isLocal === true && { isLocal }),
  teams: Array.isArray(teams) ? teams.filter(isTeam) : [],
});

export const choiceOf = (key: string): Choice => readChoices()[key] ?? { on: false, teams: [] };

export const saveChoice = (key: string, choice: Choice): void =>
  writeJson(
    choicesPath(),
    { ...readChoices(readSaved(choicesPath(), isRecord)), [key]: choice },
    0o600,
  );

/** Where a ticket is: in Linear, or in a file on this Mac. */
export const PLACES = ['linear', 'local'] as const;
export type Place = (typeof PLACES)[number];

/** Where the settings of a tenant put a new ticket, or nothing for None. */
export function defaultPlace(key: string): Place | undefined {
  const { on, isLocal } = choiceOf(key);
  return on ? 'linear' : isLocal ? 'local' : undefined;
}

/** Whether he picked teams for a tenant, which stay after he turned Linear off. */
export const hasTeams = (key: string): boolean => choiceOf(key).teams.length > 0;
