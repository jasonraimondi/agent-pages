import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type Lockfile = {
  importers: { '.': { dependencies?: Record<string, { version: string }> } };
  packages: Record<string, { resolution: string }>;
  snapshots: Record<string, { dependencies?: Record<string, string> }>;
};
type Package = { name: string; version: string; id: string; resolution: string; path: string };
type Section = { [key: string]: Section | string };

const root = join(import.meta.dirname, '..');
const read = (file: string) => readFileSync(`${root}/${file}`, 'utf8');

/** Reads the keys and values that pnpm writes, and no other YAML, because a parser would be a package that can be missing. */
function readLockfile(file: string): Lockfile {
  const top: Section = {};
  const open = [{ indent: -1, section: top }];
  // A document on pnpm itself can come first.
  for (const line of read(file).split(/^---$/m).at(-1)!.split('\n')) {
    const [, { length: indent } = '', quoted, plain, value] = line.match(/^( *)(?:'(.+?)'|(\S+?)):(?: (.+))?$/) ?? [];
    const key = quoted ?? plain;
    if (key === undefined) continue;
    while (open.at(-1)!.indent >= indent) open.pop();
    const { section } = open.at(-1)!;
    if (value !== undefined) section[key] = value === '{}' ? {} : value.replace(/^'(.*)'$/, '$1');
    else open.push({ indent, section: section[key] = {} });
  }
  return top as Lockfile;
}

/** The packages that the pages need when they run, those that a package needs included. */
export function runtimePackages(): Package[] {
  const { importers, packages, snapshots } = readLockfile('pnpm-lock.yaml');
  const found = new Map<string, Package>();
  const add = (name: string, locked: string, folder: string) => {
    // A package under another name is locked with its own name.
    const key = locked in snapshots ? locked : `${name}@${locked}`;
    if (found.has(key)) return;
    // What follows in brackets is how pnpm resolved the peers.
    const id = key.replace(/\(.*/, '');
    const path = `${folder}/${name}`;
    found.set(key, { name, version: id.slice(id.lastIndexOf('@') + 1), id, resolution: packages[id].resolution, path });
    // The path goes through the link of the package, beside which pnpm puts what the package needs.
    const beside = `${path}/${name.includes('/') ? '../..' : '..'}`;
    for (const [needed, version] of Object.entries(snapshots[key].dependencies ?? {})) add(needed, version, beside);
  };
  for (const [name, { version }] of Object.entries(importers['.'].dependencies ?? {})) add(name, version, 'node_modules');
  return [...found.values()];
}

/** The list that pnpm writes can be newer than the files, so the version of the files counts too. */
function isInstalled({ id, version, resolution, path }: Package, installed: Lockfile['packages']): boolean {
  try {
    return installed[id].resolution === resolution && JSON.parse(read(`${path}/package.json`)).version === version;
  } catch {
    return false;
  }
}

function installedPackages(): Lockfile['packages'] {
  try {
    return readLockfile('node_modules/.pnpm/lock.yaml').packages ?? {};
  } catch {
    return {};
  }
}

export function requireInstalled(): void {
  const installed = installedPackages();
  const missing = runtimePackages().filter((needed) => !isInstalled(needed, installed)).map(({ name }) => name);
  if (missing.length === 0) return;
  const installer = join(root, 'agent-pages/install.sh').replaceAll("'", "'\\''");
  throw new Error(`the agent pages in ${root} need packages that are missing or of another version: ${missing.join(', ')}.
Nothing was sent, and a running server goes on. Install them, then run the command again:
  bash '${installer}'`);
}
