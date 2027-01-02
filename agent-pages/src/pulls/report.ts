import { statSync } from 'node:fs';
import type { Workstream } from '../../ea/brief.ts';
import { urls } from './pulls.ts';

export function report(ws: Workstream) {
  if (ws.status !== 'done' || urls(ws).length) return;
  let newest: { label: string; mtime: Date; size: number } | undefined;
  for (const source of ws.sources) {
    if (!('path' in source)) continue;
    const gone = `Done, not proven: the report “${source.label}” is gone.`;
    try {
      const file = statSync(source.path);
      if (!file.isFile()) return gone;
      if (!newest || file.mtime > newest.mtime)
        newest = { label: source.label, mtime: file.mtime, size: file.size };
    } catch {
      return gone;
    }
  }
  if (!newest) return;
  if (!newest.size) return 'Done, not proven: the report “' + newest.label + '” is empty.';
  const date = newest.mtime.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return 'Report there, saved ' + date + ', ' + newest.mtime.toTimeString().slice(0, 5);
}
