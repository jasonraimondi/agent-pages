import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { which } from '../../hosts.ts';

type Listed = { pid: number; parent: number; group: number; isMarked: boolean };

/**
 * The process groups that belong to a helper, out of those that did at the last look. A group that is empty now is
 * dropped, because its number can go to a stranger. One that has a member keeps its number.
 */
export function groupsNow(listed: Listed[], before: Iterable<number>): Set<number> {
  const groups = new Set(before);
  const pids = new Set<number>();
  for (let isNew = true; isNew;) {
    isNew = false;
    for (const { pid, parent, group, isMarked } of listed) {
      if (pids.has(pid) || !(isMarked || groups.has(group) || pids.has(parent))) continue;
      pids.add(pid);
      groups.add(group);
      isNew = true;
    }
  }
  const taken = new Set(listed.map(({ group }) => group));
  return new Set([...groups].filter((group) => taken.has(group)));
}

/** All processes, or none where `ps` cannot say. The environments hold secrets, so nothing of them leaves this function. */
function processes(mark: string): Listed[] {
  const withEnvironment = process.platform === 'darwin' ? 'axwwE' : 'axwwe';
  try {
    const printed = execFileSync(
      'ps',
      [withEnvironment, '-o', 'pid=', '-o', 'ppid=', '-o', 'pgid=', '-o', 'command='],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: Infinity },
    );
    return printed.split('\n').flatMap((line) => {
      const [pid, parent, group] = line.trim().split(/\s+/, 3).map(Number);
      return group ? { pid, parent, group, isMarked: line.includes(mark) } : [];
    });
  } catch {
    return [];
  }
}

const isForClaude = (shell: string | undefined) => /(ba|z)sh$/.test(shell ?? '');
const quoted = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`;

/** The shell that Claude Code would take by itself. */
const shellOfClaude = () =>
  [process.env.CLAUDE_CODE_SHELL, process.env.SHELL].find(isForClaude) ??
  which('zsh') ??
  which('bash');

/**
 * Follows what a helper starts in process groups of its own, as Claude Code does for each command. Such a process can
 * lose its parent within milliseconds, so looking at the parents is not enough. Two things tie it to the helper:
 * - a shell that writes down its number, which is also that of its group, before it becomes the real one
 * - a mark in the environment, which macOS shows for all programs but its own, such as `/bin/sleep`
 */
export function offspring(scratch: string) {
  const folder = join(scratch, 'shell');
  const started = join(folder, 'started');
  const mark = `EA_HELPER_${randomUUID().replaceAll('-', '')}`;
  const env: NodeJS.ProcessEnv = { [mark]: '1' };
  mkdirSync(folder);
  writeFileSync(started, '');
  const shell = shellOfClaude();
  if (shell) {
    env.CLAUDE_CODE_SHELL = join(folder, basename(shell));
    writeFileSync(
      env.CLAUDE_CODE_SHELL,
      `#!/bin/sh\n{ echo $$ >>${quoted(started)}; } 2>/dev/null\nexec ${quoted(shell)} "$@"\n`,
      { mode: 0o755 },
    );
  }

  let groups = new Set<number>();
  let read = 0;
  /** Has to come often enough that the numbers of the processes cannot go round once in between. */
  const look = () => {
    const lines = readFileSync(started, 'utf8').split('\n').slice(0, -1);
    const added = lines.slice(read).map(Number);
    read = lines.length;
    groups = groupsNow(processes(`${mark}=`), [...groups, ...added]);
  };
  return {
    env,
    look,
    follow: (group: number) => groups.add(group),
    /** Looks again after each round, for what was started during it. */
    killAll: () => {
      for (let round = 0; round < 3; round++) {
        look();
        if (!groups.size) return;
        for (const group of groups) {
          try {
            process.kill(-group, 'SIGKILL');
          } catch {
            // It ended by itself.
          }
        }
      }
    },
  };
}
