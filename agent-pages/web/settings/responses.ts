import type { Link } from '../../server.ts';
import type { Outcome } from '../../src/slack/problem.ts';
import type { Delivery } from '../../src/telemetry/telemetry.ts';

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const link = (value: unknown): value is Link =>
  record(value) &&
  typeof value.href === 'string' &&
  (value.method === 'GET' || value.method === 'POST');

function unreadable(): never {
  throw new Error('the answer of the server cannot be read');
}

export type SwitchChoice = { name?: string; on?: boolean; links: { choose?: Link; app?: Link } };

function isSwitch(x: unknown): x is SwitchChoice {
  return (
    record(x) &&
    record(x.links) &&
    (x.links.choose === undefined || link(x.links.choose)) &&
    (x.links.app === undefined || link(x.links.app)) &&
    (x.name === undefined || typeof x.name === 'string') &&
    (x.on === undefined ? x.links.choose === undefined : typeof x.on === 'boolean')
  );
}

export function switchFrom(x: unknown): SwitchChoice {
  return isSwitch(x) ? x : unreadable();
}

export type AppState = (Outcome | { kind: 'unchecked' | 'asking' }) & {
  askAgainIn?: number;
  links: { check?: Link };
};

function isApp(x: unknown): x is AppState {
  if (
    !record(x) ||
    !record(x.links) ||
    (x.links.check !== undefined && !link(x.links.check)) ||
    (x.askAgainIn !== undefined && typeof x.askAgainIn !== 'number')
  )
    return false;
  switch (x.kind) {
    case 'works':
      return (
        typeof x.user === 'string' && typeof x.team === 'string' && typeof x.readAt === 'number'
      );
    case 'unreadable':
      return typeof x.field === 'string';
    case 'unknown':
      return x.error === null || typeof x.error === 'string';
    case 'scopes':
      return Array.isArray(x.missing) && x.missing.every((s: unknown) => typeof s === 'string');
    case 'paused':
      return typeof x.until === 'number';
    case 'unchecked':
    case 'asking':
    case 'expires':
    case 'wrongKind':
    case 'refused':
    case 'denied':
    case 'twoFactor':
    case 'moving':
    case 'down':
    case 'silent':
      return true;
    default:
      return false;
  }
}

export function appFrom(x: unknown): AppState {
  return isApp(x) ? x : unreadable();
}

export type CountingState = {
  on: boolean;
  address: string;
  delivery?: Delivery;
  askAgainIn?: number;
  links: { choose: Link };
};

function isDelivery(x: unknown): x is Delivery {
  if (!record(x)) return false;
  switch (x.kind) {
    case 'waiting':
      return true;
    case 'failed':
      return typeof x.at === 'number' && typeof x.status === 'number';
    case 'sent':
    case 'lost':
    case 'refused':
    case 'moved':
    case 'silent':
    case 'unreadable':
    case 'wrongForm':
      return typeof x.at === 'number';
    default:
      return false;
  }
}

function isCounting(x: unknown): x is CountingState {
  return (
    record(x) &&
    record(x.links) &&
    link(x.links.choose) &&
    typeof x.on === 'boolean' &&
    typeof x.address === 'string' &&
    (x.delivery === undefined || isDelivery(x.delivery)) &&
    (x.askAgainIn === undefined || typeof x.askAgainIn === 'number')
  );
}

export function countingFrom(x: unknown): CountingState {
  return isCounting(x) ? x : unreadable();
}

export type LinearProblem =
  | { kind: 'paused'; until: number }
  | { kind: 'silent' | 'refused' | 'unreadable' };
export type Tickets = {
  name: string;
  on: boolean;
  isLocal?: boolean;
  teams: { id: string; name: string; isPicked: boolean }[];
  hasTeams: boolean;
  problem: LinearProblem | null;
  links: { choose: Link; check: Link; teams?: Link };
};

export type LinearSettings = Tickets | { links: { choose?: undefined }; name?: undefined };
export const canChoose = (x: LinearSettings | null): x is Tickets => Boolean(x?.links.choose);

function isProblem(x: unknown): x is LinearProblem {
  return (
    record(x) &&
    (x.kind === 'silent' ||
      x.kind === 'refused' ||
      x.kind === 'unreadable' ||
      (x.kind === 'paused' && typeof x.until === 'number'))
  );
}

function isTickets(x: Record<string, unknown>): x is Tickets {
  return (
    record(x.links) &&
    link(x.links.choose) &&
    link(x.links.check) &&
    (x.links.teams === undefined || link(x.links.teams)) &&
    typeof x.name === 'string' &&
    typeof x.on === 'boolean' &&
    (x.isLocal === undefined || typeof x.isLocal === 'boolean') &&
    typeof x.hasTeams === 'boolean' &&
    (x.problem === null || isProblem(x.problem)) &&
    Array.isArray(x.teams) &&
    x.teams.every(
      (t: unknown) =>
        record(t) &&
        typeof t.id === 'string' &&
        typeof t.name === 'string' &&
        typeof t.isPicked === 'boolean',
    )
  );
}

export function linearFrom(x: unknown): LinearSettings {
  if (!record(x) || !record(x.links)) return unreadable();
  if (x.links.choose === undefined) return { links: {} };
  return isTickets(x) ? x : unreadable();
}
