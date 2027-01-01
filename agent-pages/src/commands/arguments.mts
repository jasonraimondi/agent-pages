import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

/** An agent called the command wrongly, so it also gets the usage text. */
export class UsageError extends Error {}

export function flag(args: string[], name: string): string | undefined {
  const prefix = `${name}=`;
  const eq = args.findIndex((a) => a.startsWith(prefix));
  const exact = args.indexOf(name);
  if (eq !== -1 && (exact === -1 || eq < exact)) {
    const value = args[eq].slice(prefix.length);
    args.splice(eq, 1);
    return value;
  }
  if (exact === -1) return undefined;
  const value = args[exact + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new UsageError(`${name} needs a value`);
  }
  args.splice(exact, 2);
  return value;
}

export function hasFlag(args: string[], name: string): boolean {
  const i = args.indexOf(name);
  if (i === -1) return false;
  args.splice(i, 1);
  return true;
}

export function positional(args: string[], count: number): string[] {
  if (args.length !== count) throw new UsageError(`expected ${count} argument(s)`);
  return args;
}

export function readJsonFile(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`can't read ${file}: ${(err as Error).message}`);
  }
}

function realOrResolved(path: string): string {
  const abs = resolve(path);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

function isInsideDir(target: string, parent: string): boolean {
  const rel = relative(realOrResolved(parent), realOrResolved(target));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** The folder whose repository owns a push: `--repo`, or the working directory unless that is in the notebook. */
export function pushFolder(repo: string | undefined): string {
  if (repo !== undefined) {
    if (repo.trim() === '') throw new UsageError('--repo needs a directory');
    const repoDir = resolve(repo);
    if (!statSync(repoDir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`--repo: no directory ${repoDir}`);
    }
    return repoDir;
  }
  const notebook = process.env.AI_NOTEBOOK_PATH;
  const cwd = process.cwd();
  if (notebook && isInsideDir(cwd, notebook)) {
    throw new Error(
      `refusing to push with cwd inside $AI_NOTEBOOK_PATH (${cwd}); run from the target repository or pass --repo <path>`,
    );
  }
  return cwd;
}

export function parseTimeout(timeout: string | undefined): number {
  if (timeout === undefined) return Infinity;
  if (timeout.trim() === '')
    throw new UsageError('--timeout takes a non-negative number of seconds');
  const seconds = Number(timeout);
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new UsageError('--timeout takes a non-negative number of seconds');
  }
  return seconds;
}
