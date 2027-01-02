import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, readlinkSync, statSync } from 'node:fs';
import { join } from 'node:path';

type Dependencies = Record<string, { version: string }>;
type Lockfile = {
  importers: { '.': { dependencies?: Dependencies; devDependencies?: Dependencies } };
  packages: Record<string, { resolution: string }>;
  snapshots: Record<string, { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }>;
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

/** The packages that the pages need when they run, those that a package needs included. One that is reached by several links comes once for each. */
export function runtimePackages(): Package[] {
  return lockedPackages(false);
}

function lockedPackages(development: boolean): Package[] {
  const skipped = new Set<string>(development ? JSON.parse(read('node_modules/.modules.yaml')).skipped : []);
  const { importers, packages, snapshots } = readLockfile('pnpm-lock.yaml');
  const found: Package[] = [];
  const walked = new Set<string>();
  const add = (name: string, locked: string, folder: string) => {
    // A package under another name is locked with its own name.
    const key = locked in snapshots ? locked : `${name}@${locked}`;
    // What follows in brackets is how pnpm resolved the peers.
    const id = key.replace(/\(.*/, '');
    const path = `${folder}/${name}`;
    found.push({ name, version: id.slice(id.lastIndexOf('@') + 1), id, resolution: packages[id].resolution, path });
    if (walked.has(key)) return;
    walked.add(key);
    // The path goes through the link of the package, beside which pnpm puts what the package needs.
    const beside = `${path}/${id.includes('/') ? '../..' : '..'}`;
    const snapshot = snapshots[key];
    for (const [needed, version] of Object.entries(snapshot.dependencies ?? {})) add(needed, version, beside);
    if (development) for (const [needed, version] of Object.entries(snapshot.optionalDependencies ?? {})) {
      if (!skipped.has(`${needed}@${version}`)) add(needed, version, beside);
    }
  };
  const importer = importers['.'];
  const direct = development ? importer.devDependencies : importer.dependencies;
  for (const [name, { version }] of Object.entries(direct ?? {})) add(name, version, 'node_modules');
  return found;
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

export function canBuild(): boolean {
  try {
    const installed = installedPackages();
    return lockedPackages(true).every((needed) => isInstalled(needed, installed));
  } catch {
    return false;
  }
}

export const entries = ['index.html', 'ea/desk/index.html', 'slack/index.html', 'later/index.html', 'notebook/index.html', 'settings.html'];

export function dist() {
  return process.env.AGENT_PAGES_TEST_ROOT === root ? process.env.AGENT_PAGES_TEST_DIST! : join(root, 'dist');
}

export function buildInputs() {
  const files = readdirSync(join(import.meta.dirname, 'web'), { recursive: true, encoding: 'utf8' })
    .filter((file) => /(^|\/)[^./][^/]*\.(html|css|[cm]?[jt]sx?|json|svg)$/.test(file))
    .map((file) => join('web', file));
  files.push('build.ts', 'ea/ticket-state.mjs', ...readdirSync(import.meta.dirname).filter((name) => name.endsWith('.mjs')));
  return files.sort();
}

export function buildId(files = buildInputs()): string {
  const hash = createHash('sha256');
  for (const name of files) {
    const file = join(import.meta.dirname, name);
    if (statSync(file).isFile()) hash.update(name).update('\0').update(readFileSync(file)).update('\0');
  }
  const { importers, packages, snapshots } = readLockfile('pnpm-lock.yaml');
  const seen = new Set<string>();
  function include(name: string, version: string) {
    const key = version in snapshots ? version : `${name}@${version}`;
    if (seen.has(key)) return;
    seen.add(key);
    const snapshot = snapshots[key];
    hash.update(key).update(packages[key.replace(/\(.*/, '')].resolution);
    for (const [dependency, locked] of Object.entries({ ...snapshot.dependencies, ...snapshot.optionalDependencies })) {
      include(dependency, locked);
    }
  }
  for (const name of ['react', 'react-dom', 'vite-plus']) {
    const locked = importers['.'].devDependencies?.[name];
    if (locked) include(name, locked.version);
  }
  return hash.digest('hex').slice(0, 12);
}

export function currentBuild(folder = dist()): string | undefined {
  try {
    return readlinkSync(join(folder, 'current'));
  } catch {
    return undefined;
  }
}

export function complete(folder: string): boolean {
  try {
    const sizes: Record<string, number> = JSON.parse(readFileSync(join(folder, 'files.json'), 'utf8'));
    return entries.every((file) => sizes[file] > 0) && Object.keys(sizes).some((file) => file.startsWith('assets/')) &&
      Object.entries(sizes).every(([file, size]) => size > 0 && statSync(join(folder, file)).size === size);
  } catch {
    return false;
  }
}

export function missingPackages() {
  const installed = installedPackages();
  return new Set(runtimePackages().filter((needed) => !isInstalled(needed, installed)).map(({ name }) => name));
}

export function requireInstalled(): void {
  const missing = missingPackages();
  let problem = `packages that are missing or of another version: ${[...missing].join(', ')}`;
  if (missing.size === 0) {
    const id = currentBuild();
    if (id && id === buildId() && complete(join(dist(), id))) return;
    problem = 'a build of the pages for this checkout. With locked packages, rebuild here with node agent-pages/build.ts';
  }
  const installer = join(root, 'agent-pages/install.sh').replaceAll("'", "'\\''");
  throw new Error(`the agent pages in ${root} need ${problem}.
Nothing was sent, and a running server goes on. Run the installer, then run the command again:
  bash '${installer}'`);
}
