import { readdir, realpath, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, posix, relative, sep } from 'node:path';
import { HttpError, MAX_TEXT_FILE_BYTES, readRegularFile } from '../../http.ts';

/** Only text, which the page draws as text, whatever it holds. */
const OPENS = new Set(
  `.md .txt .log .err .out .json .jsonl .csv .tsv .yaml .yml .toml .xml .patch .diff .sql .sh .zsh .py .go
  .ts .tsx .mts .cts .js .jsx .mjs .cjs .css .html .vue .svelte .svg .mmd .puml`.split(/\s+/),
);
const MAX_SHOWN = 400_000;
const MAX_ROWS = 500;
const MAX_BULK_LINKS = 500;
const INDEX_MS = 10_000;
/** Raw files, far too many to index. A folder in it is read when it is opened. */
const BULK = '_bulk';
const DATED = /^\d{4}-\d{2}-\d{2}/;

export type Row = { path: string; name: string; isFolder: boolean; canOpen: boolean };
export type Rows = { rows: Row[]; total: number };
export type Filter = { sort: 'Updated' | 'Name'; onlyNotes: boolean; hours: number };
export type Note = {
  path: string;
  text: string;
  isCut: boolean;
  /** The address of each target that leads somewhere, with a "/" at the end of a folder. */
  links: { wiki: Record<string, string>; files: Record<string, string> };
};

type Times = { birth: number; modified: number };
type Index = {
  files: Map<string, Times>;
  /** The newest edit of each file, and of any file below each folder. */
  updated: Map<string, number>;
  /** The files with a name, in lower case and without `.md`. */
  named: Map<string, string[]>;
};

const isShown = (name: string) => name !== '' && !name.startsWith('.');
const isNote = (path: string) => path.endsWith('.md');
const canOpen = (path: string) => OPENS.has(extname(path).toLowerCase());
const nameKey = (path: string) => posix.basename(path).toLowerCase().replace(/\.md$/, '');
const missing = () =>
  new HttpError(404, 'There is nothing here. It may have been moved or deleted.');

async function indexOf(root: string): Promise<Index> {
  const index: Index = { files: new Map(), updated: new Map(), named: new Map() };
  async function walk(folder: string): Promise<void> {
    const entries = await readdir(join(root, folder), { withFileTypes: true }).catch(() => []);
    await Promise.all(
      entries.map(async (entry) => {
        const path = folder ? `${folder}/${entry.name}` : entry.name;
        if (!isShown(entry.name) || path === BULK) return;
        if (entry.isDirectory()) return walk(path);
        const info = entry.isFile() && (await stat(join(root, path)).catch(() => null));
        if (info) index.files.set(path, { birth: info.birthtimeMs, modified: info.mtimeMs });
      }),
    );
  }
  await walk('');
  for (const [path, { modified }] of index.files) {
    const key = nameKey(path);
    index.named.set(key, [...(index.named.get(key) ?? []), path]);
    for (let at = path; at !== '.'; at = posix.dirname(at))
      index.updated.set(at, Math.max(modified, index.updated.get(at) ?? 0));
  }
  return index;
}

/** The paths that pass, with the folders above them, or null when nothing is left out. */
function passing({ files }: Index, { onlyNotes, hours }: Filter): Set<string> | null {
  if (!onlyNotes && !hours) return null;
  const since = hours ? Date.now() - hours * 3_600_000 : 0;
  const passed = new Set<string>();
  for (const [path, { birth }] of files) {
    if (birth < since || (onlyNotes && !isNote(path))) continue;
    for (let at = path; at !== '.'; at = posix.dirname(at)) passed.add(at);
  }
  return passed;
}

const rank = ({ name, isFolder }: Row) => (DATED.test(name) ? 1 : isFolder ? 0 : 2);

/** Folders, then what starts with a date, newest first, then other files. */
const byName = (a: Row, b: Row) =>
  rank(a) - rank(b) ||
  (rank(a) === 1 ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name));

function sorted(rows: Row[], sort: Filter['sort'], { updated }: Index): Rows {
  const at = ({ path }: Row) => updated.get(path) ?? 0;
  rows.sort(sort === 'Name' ? byName : (a, b) => at(b) - at(a) || a.path.localeCompare(b.path));
  return { rows: rows.slice(0, MAX_ROWS), total: rows.length };
}

/** Reads the notebook below one folder, and nothing outside of it or hidden in it. */
export class Vault {
  readonly root: string;
  #index: Promise<Index> | undefined;
  #indexedAt = 0;

  constructor(root: string) {
    this.root = root;
  }

  exists(): boolean {
    return existsSync(this.root);
  }

  /** Every list and note of 10 seconds shares one look at the files. */
  #files(): Promise<Index> {
    if (!this.#index || Date.now() - this.#indexedAt > INDEX_MS) {
      this.#indexedAt = Date.now();
      this.#index = indexOf(this.root);
    }
    return this.#index;
  }

  /** Follows every link of a path first, because one in the notebook can lead out of it or to a hidden file. */
  async #find(path: string): Promise<{ real: string; isFolder: boolean; size: number }> {
    if (path !== '' && !path.split('/').every(isShown)) throw missing();
    try {
      const root = await realpath(this.root);
      const real = await realpath(join(root, path));
      const inside = relative(root, real);
      if (inside !== '' && !inside.split(sep).every(isShown)) throw missing();
      const info = await stat(real);
      if (!info.isDirectory() && !info.isFile()) throw missing();
      return { real, isFolder: info.isDirectory(), size: info.size };
    } catch {
      throw missing();
    }
  }

  async folder(path: string, filter: Filter): Promise<Rows> {
    const { real, isFolder } = await this.#find(path);
    if (!isFolder) throw missing();
    const index = await this.#files();
    const passed = passing(index, filter);
    const rows = await Promise.all(
      (await readdir(real, { withFileTypes: true })).map(async (entry): Promise<Row[]> => {
        const { name } = entry;
        const at = path ? `${path}/${name}` : name;
        if (!isShown(name) || (passed && !passed.has(at))) return [];
        if (entry.isDirectory()) return [{ path: at, name, isFolder: true, canOpen: true }];
        if (entry.isFile()) return [{ path: at, name, isFolder: false, canOpen: canOpen(name) }];
        const target = await this.#find(at).catch(() => null);
        if (!target) return [];
        const opens = target.isFolder || canOpen(target.real);
        return [{ path: at, name, isFolder: target.isFolder, canOpen: opens }];
      }),
    );
    return sorted(rows.flat(), filter.sort, index);
  }

  /** Every file but those of `_bulk`. */
  async flat(filter: Filter): Promise<Rows> {
    const index = await this.#files();
    const passed = passing(index, filter);
    const rows = [...index.files.keys()]
      .filter((path) => !passed || passed.has(path))
      .map((path) => ({
        path,
        name: posix.basename(path),
        isFolder: false,
        canOpen: canOpen(path),
      }));
    if (filter.sort === 'Name') {
      rows.sort((a, b) => a.path.localeCompare(b.path));
      return { rows: rows.slice(0, MAX_ROWS), total: rows.length };
    }
    return sorted(rows, filter.sort, index);
  }

  async note(path: string): Promise<Note> {
    const { real, isFolder, size } = await this.#find(path);
    if (isFolder) throw missing();
    if (!canOpen(real)) throw new HttpError(415, 'This type of file is not shown here.');
    if (size > MAX_TEXT_FILE_BYTES)
      throw new HttpError(415, 'This file is over 2 MB, so it is not shown here.');
    const whole = readRegularFile(real).toString('utf8');
    if (whole.includes('\0')) throw new HttpError(415, 'This file is not text.');
    const text = whole.slice(0, MAX_SHOWN);
    return { path, text, isCut: text !== whole, links: await this.#links(path, text) };
  }

  /** Looks up whatever could be a link in the text. The page decides what is one. */
  async #links(from: string, text: string): Promise<Note['links']> {
    const wiki: Record<string, string> = Object.create(null);
    const files: Record<string, string> = Object.create(null);
    if (!isNote(from)) return { wiki, files };
    const index = await this.#files();
    for (const [, target] of text.matchAll(/\[\[([^[\]|#\n\\]+)/g)) {
      const found = this.#named(from, target.trim(), index);
      if (found) wiki[target.trim()] = found;
    }
    const inBulk = new Map<string, string[]>();
    for (const [, linked, code] of text.matchAll(/\]\(([^()\s#]+)|`([^`\s]+)`/g)) {
      const target = linked ?? code;
      if (code && !code.includes('/')) continue;
      const paths = this.#pathsOf(from, target);
      const found = paths.find((path) => index.updated.has(path));
      if (found) files[target] = index.files.has(found) ? found : `${found}/`;
      else if (inBulk.size < MAX_BULK_LINKS) {
        const bulk = paths.filter((path) => path.startsWith(`${BULK}/`));
        if (bulk.length) inBulk.set(target, bulk);
      }
    }
    for (const [target, paths] of inBulk)
      for (const path of paths) {
        const found = await this.#find(path).catch(() => null);
        if (found) files[target] ??= found.isFolder ? `${path}/` : path;
      }
    return { wiki, files };
  }

  /** The note with this name: the one in the same folder, else the one least deep. */
  #named(from: string, target: string, { files, named }: Index): string | undefined {
    if (target.includes('/'))
      return this.#pathsOf(from, target)
        .flatMap((path) => [`${path}.md`, path])
        .find((path) => files.has(path));
    const depth = (path: string) => (dirname(path) === dirname(from) ? 0 : path.split('/').length);
    return named
      .get(nameKey(target))
      ?.toSorted((a, b) => depth(a) - depth(b) || a.localeCompare(b))[0];
  }

  /** What a target can mean: a path from the folder of the note, or one from the top of the notebook. */
  #pathsOf(from: string, target: string): string[] {
    let path = target;
    try {
      path = decodeURIComponent(target);
    } catch {}
    path = path.replace(/^~(?=\/)/, homedir());
    if (path.startsWith(`${this.root}/`)) path = path.slice(this.root.length);
    const fromTop = posix.join('/', path).slice(1).replace(/\/$/, '');
    if (path.startsWith('/')) return [fromTop];
    return [posix.join(dirname(from), path).replace(/\/$/, ''), fromTop];
  }
}
