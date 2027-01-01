import { type AgentPane, detectPane } from '../../hosts.mts';

/** `core` is the socket of the Herdr core that has the terminal. Each core counts its terminals from `t1`. */
export type LiveWaiter = {
  pid: number;
  startedAt: string;
  agentPane?: AgentPane;
  core?: string;
};

export type WaiterRecord = Omit<LiveWaiter, 'pid'>;

export type Target = 'desk' | 'session';

/** Formats a live waiter for human-readable status and error messages. */
export const formatWaiter = ({ pid, agentPane }: Pick<LiveWaiter, 'pid' | 'agentPane'>): string =>
  `pid ${pid}${agentPane?.id ? ` (${agentPane.id})` : ''}`;

/** What this process says of its own wait. */
export function ownRecord(env: NodeJS.ProcessEnv, now: Date): WaiterRecord {
  const agentPane = detectPane(env);
  const core = env.HC_TERMINAL_SOCKET;
  return {
    startedAt: now.toISOString(),
    ...(agentPane && { agentPane }),
    ...(core && { core }),
  };
}

/** Reads each field by itself, because a record that is older or damaged can lack any. */
export function readRecord(pid: number, saved: unknown): LiveWaiter {
  const { startedAt, agentPane, core } = (saved ?? {}) as Record<string, unknown>;
  const pane = agentPane as AgentPane | null | undefined;
  return {
    pid,
    startedAt: typeof startedAt === 'string' ? startedAt : '',
    ...(pane && typeof pane.id === 'string' && { agentPane: pane }),
    ...(typeof core === 'string' && { core }),
  };
}
