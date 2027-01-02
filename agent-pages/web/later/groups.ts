import type { putOffItems } from '../../ea/server.ts';

export type Group = ReturnType<typeof putOffItems>[number];
type Row = Group['items'][number];

function isRow(row: unknown): row is Row {
  return (
    !!row &&
    typeof row === 'object' &&
    'kind' in row &&
    (row.kind === 'action' ||
      row.kind === 'question' ||
      row.kind === 'concern' ||
      row.kind === 'decision') &&
    'title' in row &&
    typeof row.title === 'string' &&
    (!('text' in row) || typeof row.text === 'string') &&
    'workstream' in row &&
    typeof row.workstream === 'string' &&
    'href' in row &&
    typeof row.href === 'string' &&
    'isOld' in row &&
    typeof row.isOld === 'boolean' &&
    (!('at' in row) || typeof row.at === 'string')
  );
}

function isGroup(group: unknown): group is Group {
  return (
    !!group &&
    typeof group === 'object' &&
    'key' in group &&
    typeof group.key === 'string' &&
    'name' in group &&
    typeof group.name === 'string' &&
    'items' in group &&
    Array.isArray(group.items) &&
    group.items.every(isRow)
  );
}

export function groupsFrom(view: unknown): Group[] {
  if (
    view &&
    typeof view === 'object' &&
    'groups' in view &&
    Array.isArray(view.groups) &&
    view.groups.every(isGroup)
  ) {
    return view.groups;
  }
  throw new Error('the answer of the server cannot be read');
}
