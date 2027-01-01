import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as Effect from 'effect/Effect';
import type { AgentPane } from '../../hosts.mts';
import { dirId, home, readJson, writeJson } from '../../store.mts';
import { takenOf } from '../handover/record.mts';
import type { LaunchDesk } from './desks.mts';
import { lastChange } from './record.mts';

const panesOf = (dir: string) => join(home(), 'panes', dirId(dir));

/** Remembers that an agent in `pane` worked on a desk, and when. Only an act on the desk calls this, never a look. An EA can take over a desk without a push of a brief. */
export function recordPane(dir: string, pane: AgentPane | null | undefined): void {
  if (!pane) return;
  writeJson(join(panesOf(dir), `${encodeURIComponent(`${pane.host}:${pane.id}`)}.json`), pane);
}

export type SeenPane = { pane: AgentPane; at: number; forget(): void };

const timeOf = (path: string) => statSync(path, { throwIfNoEntry: false })?.mtimeMs;

function recordsIn(folder: string): SeenPane[] {
  if (!existsSync(folder)) return [];
  const names = readdirSync(folder).filter((name) => name.endsWith('.json'));
  return names.flatMap((name) => {
    const path = join(folder, name);
    const pane = readJson(path) as AgentPane | null;
    const at = timeOf(path);
    if (!pane || at === undefined) return [];
    const forget = () => {
      // It can have worked on the desk again while Herdr was asked.
      if (timeOf(path) === at) rmSync(path, { force: true });
    };
    return [{ pane, at, forget }];
  });
}

/** The terminals whose agents worked on a desk, the last one first. */
export const seenPanes = Effect.fnUntraced(function* ({ dir, agentPane }: LaunchDesk) {
  const seen = recordsIn(panesOf(dir)).sort((a, b) => b.at - a.at);
  // A desk from an older version has only the terminal of the last push.
  if (agentPane && !seen.some(({ pane }) => pane.id === agentPane.id)) {
    seen.push({ pane: agentPane, at: lastChange(dir, ['briefs']), forget: () => {} });
  }
  const taken = yield* takenOf(dir);
  // An EA that handed the desk over is out, but the next session in its terminal is not.
  return seen.filter(
    ({ pane, at }) =>
      !taken.some((end) => end.from.terminal === pane.id && at <= Date.parse(end.at)),
  );
});
