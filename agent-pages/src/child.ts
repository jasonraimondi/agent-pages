import type { ChildProcess } from 'node:child_process';

const SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;

/**
 * Lets no child outlive this process, because one that hangs would stay when a signal or an uncaught exception ends the
 * server. Gives what ends the child with SIGKILL, which has to be called also for one that ended by itself.
 */
export function tied(child: ChildProcess): () => void {
  const end = () => {
    for (const name of SIGNALS) process.off(name, onSignal);
    process.off('exit', end);
    child.kill('SIGKILL');
  };
  const onSignal = (name: NodeJS.Signals) => {
    end();
    process.kill(process.pid, name);
  };
  for (const name of SIGNALS) process.once(name, onSignal);
  process.once('exit', end);
  return end;
}
