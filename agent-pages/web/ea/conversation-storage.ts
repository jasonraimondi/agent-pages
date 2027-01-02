import type { AttachmentView } from '../../attach.ts';
import { isMode, type PendingMessage, type Typed } from './conversation-types.ts';

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isAttachment = (value: unknown): value is AttachmentView =>
  isObject(value) &&
  (value.kind === 'image' || value.kind === 'file') &&
  typeof value.name === 'string' &&
  typeof value.path === 'string' &&
  typeof value.marker === 'string' &&
  typeof value.href === 'string';

export function failure(error: unknown) {
  const status =
    error instanceof Error && 'status' in error && typeof error.status === 'number'
      ? error.status
      : undefined;
  return { status, message: error instanceof Error ? error.message : String(error) };
}

const hasText = (value: Record<string, unknown>) =>
  typeof value.text === 'string' &&
  isMode(value.mode) &&
  Array.isArray(value.attachments) &&
  value.attachments.every(isAttachment);

export const isTyped = (value: unknown): value is Omit<Typed, 'name'> & { name?: string } =>
  isObject(value) &&
  hasText(value) &&
  (value.name === undefined || typeof value.name === 'string') &&
  (value.about === undefined || typeof value.about === 'string');

export const isPending = (value: unknown): value is PendingMessage =>
  isObject(value) &&
  hasText(value) &&
  typeof value.key === 'string' &&
  typeof value.at === 'number' &&
  (value.workstream === null || typeof value.workstream === 'string') &&
  (value.ticket === undefined || typeof value.ticket === 'string') &&
  (value.place === undefined || value.place === 'linear' || value.place === 'local') &&
  (value.size === undefined || value.size === 'short' || value.size === 'complete') &&
  (value.failed === undefined || typeof value.failed === 'string') &&
  (value.refused === undefined || typeof value.refused === 'string') &&
  (value.taken === undefined || typeof value.taken === 'boolean') &&
  (value.old === undefined || typeof value.old === 'boolean');

type Kind = 'typed' | 'outbox' | 'read';
const prefix = (desk: string, kind: Kind) => `ea-${kind}:${desk}:`;

// What was typed or not yet sent outlives the tab. A browser that stores nothing still has it until then.
export function storage(desk: string) {
  function save(kind: Kind, key: string, value: unknown, to = desk) {
    try {
      const name = prefix(to, kind) + key;
      if (value === null) localStorage.removeItem(name);
      else localStorage.setItem(name, JSON.stringify(value));
    } catch {}
  }
  function entries(kind: Kind): [string, unknown][] {
    const start = prefix(desk, kind);
    try {
      return Object.keys(localStorage)
        .filter((name) => name.startsWith(start))
        .flatMap((name) => {
          const raw = localStorage.getItem(name);
          if (raw === null) return [];
          const value: unknown = JSON.parse(raw);
          return [[name.slice(start.length), value]];
        });
    } catch {
      return [];
    }
  }
  function saved<T>(kind: Kind, isValue: (value: unknown) => value is T): [string, T][] {
    return entries(kind).flatMap(([key, value]) => (isValue(value) ? [[key, value]] : []));
  }
  function move(to: string) {
    for (const kind of ['typed', 'outbox'] satisfies Kind[]) {
      for (const [key, value] of entries(kind)) {
        save(kind, key, null);
        save(kind, key, value, to);
      }
    }
  }
  return { save, saved, move };
}
