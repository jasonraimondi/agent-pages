import type { Link } from '../../server.ts';
import type { Linear } from '../../src/linear/linear.ts';
import type { LocalTicket } from '../../local-tickets.ts';
import { isObject } from './conversation-storage.ts';

type LinearList = ReturnType<Linear['tickets']>;
type LinearTicket = NonNullable<LinearList['tickets']>[number];
type Problem = NonNullable<LinearList['problem']>;
type Links = { start?: Link; close?: Link; closing?: Link };
export type TicketRow = Partial<LinearTicket> & {
  number: string;
  isLocal?: boolean;
  links?: Links;
};
export type TicketList = Pick<LinearList, 'teams' | 'readAt' | 'now'> & {
  tickets: TicketRow[] | null;
  linked: (LinearList['linked'][number] & { isLocal?: boolean })[];
  links: { settings: Link; refresh?: Link };
  isLocal?: boolean;
  isReading?: boolean;
  isSoon?: boolean;
  isAsking?: boolean;
  hasMore?: boolean;
  askAgainIn?: number;
  problem?: Problem | null;
  trouble?: string;
  damaged?: string[];
  conflicts?: { name: string; number: string }[];
  hidden?: string[];
};
export type Press = Pick<LocalTicket, 'number'> & { state: string; was: string; closedAt?: string };

function isLink(value: unknown): value is Link {
  return (
    isObject(value) &&
    typeof value.href === 'string' &&
    (value.method === 'GET' || value.method === 'POST')
  );
}

const optional = <T>(
  value: unknown,
  test: (value: unknown) => value is T,
): value is T | undefined => value === undefined || test(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number';
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isNullableString = (value: unknown): value is string | null =>
  value === null || isString(value);
const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isString);

function isRow(value: unknown): value is TicketRow {
  if (!isObject(value)) return false;
  const { links } = value;
  return (
    isString(value.number) &&
    optional(value.title, isString) &&
    optional(value.state, isString) &&
    optional(value.url, isNullableString) &&
    optional(value.priority, isNullableString) &&
    optional(value.due, isNullableString) &&
    optional(value.isStarted, isBoolean) &&
    optional(value.isLocal, isBoolean) &&
    (links === undefined ||
      (isObject(links) &&
        optional(links.start, isLink) &&
        optional(links.close, isLink) &&
        optional(links.closing, isLink)))
  );
}

function isLinked(value: unknown): value is TicketList['linked'][number] {
  return (
    isObject(value) &&
    isString(value.number) &&
    isString(value.state) &&
    isString(value.type) &&
    isNullableString(value.url) &&
    optional(value.isLocal, isBoolean)
  );
}

function isProblem(value: unknown): value is Problem | null {
  if (value === null) return true;
  return (
    isObject(value) &&
    (value.kind === 'refused' ||
      value.kind === 'unreadable' ||
      ((value.kind === 'paused' || value.kind === 'silent') && isNumber(value.until)))
  );
}

function isConflicts(value: unknown): value is NonNullable<TicketList['conflicts']> {
  return (
    Array.isArray(value) &&
    value.every(
      (entry: unknown) => isObject(entry) && isString(entry.name) && isString(entry.number),
    )
  );
}

export function isList(value: unknown): value is TicketList {
  if (!isObject(value)) return false;
  const { links, tickets, linked, readAt } = value;
  return (
    isObject(links) &&
    isLink(links.settings) &&
    optional(links.refresh, isLink) &&
    (tickets === null || (Array.isArray(tickets) && tickets.every(isRow))) &&
    Array.isArray(linked) &&
    linked.every(isLinked) &&
    isStrings(value.teams) &&
    isNumber(value.now) &&
    (readAt === null || isNumber(readAt)) &&
    optional(value.isLocal, isBoolean) &&
    optional(value.isReading, isBoolean) &&
    optional(value.isSoon, isBoolean) &&
    optional(value.isAsking, isBoolean) &&
    optional(value.hasMore, isBoolean) &&
    optional(value.askAgainIn, isNumber) &&
    optional(value.problem, isProblem) &&
    optional(value.trouble, isString) &&
    optional(value.damaged, isStrings) &&
    optional(value.conflicts, isConflicts) &&
    optional(value.hidden, isStrings)
  );
}

function isPress(value: unknown): value is Press {
  return (
    isObject(value) &&
    isString(value.number) &&
    isString(value.state) &&
    isString(value.was) &&
    optional(value.closedAt, isString)
  );
}

export function readClosing(value: unknown): { state: string; back?: { undo: Press; link: Link } } {
  if (isObject(value) && isString(value.state)) {
    const { state, undo, links } = value;
    if (undo === undefined) return { state };
    if (isPress(undo) && isObject(links) && isLink(links.undo))
      return { state, back: { undo, link: links.undo } };
  }
  throw unreadable();
}

export const unreadable = () =>
  Object.assign(new Error('the answer of the server cannot be read'), { status: 0 });
