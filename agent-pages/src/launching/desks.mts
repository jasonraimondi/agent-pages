import { homedir } from 'node:os';
import { sep } from 'node:path';
import * as Clock from 'effect/Clock';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import type { AgentPane } from '../../hosts.mts';
import { HttpError } from '../../http.mts';
import type { EaState } from './state.mts';

export type LaunchDesk = { dir: string; tenant?: string; agentPane?: AgentPane };

export type Options = {
  desk: (id: string) => LaunchDesk | undefined;
  /** Every desk by id, to look for a quiet one. */
  ids: () => string[];
  /** The folder of every desk, also of one without a brief. */
  dirs: () => string[];
  /** Whether nothing on a desk is left to do for its EA. */
  isIdle: (dir: string) => boolean;
  /** Whether the user sent something for his EA that no agent has read. */
  hasUnread: (dir: string) => boolean;
  /** Called when the state of the EA of a desk can have changed. */
  onChange: (id: string) => void;
  quietMs: number;
  /** How long the tabs of a desk share one look, so that many open tabs do not run many `hc`. */
  freshMs: number;
  /** How long the end of a terminal may take. */
  killMs: number;
  fullTokens: number;
  /** How long Herdr can need to drop the record of a `wait` that was stopped. */
  settleMs: number;
};

/** What the tabs share of a desk, until a time. */
type Look = { state: Effect.Effect<EaState, Error>; until: number };

/** The desks of this server, and what its launcher does on them now. */
export class Desks extends Context.Service<
  Desks,
  Options & {
    findClaude: () => string | undefined;
    starting: Set<string>;
    looks: Map<string, Look>;
  }
>()('agent-pages/launching/Desks') {}

/** Drops what the tabs share, and tells them to ask again. */
export const changed = Effect.fnUntraced(function* (id: string) {
  const { looks, onChange } = yield* Desks;
  looks.delete(id);
  onChange(id);
});

/** An agent or the user asks for something that does not hold now. */
class Refused extends HttpError {
  readonly _tag = 'Refused';
}

export const refuse = (why: string) => Effect.fail(new Refused(409, why));

export const isoNow = Effect.map(Clock.currentTimeMillis, (now) => new Date(now).toISOString());

export const shown = (path: string) =>
  path.startsWith(`${homedir()}${sep}`) ? `~${path.slice(homedir().length)}` : path;
