import type { Row, Rows } from '../../src/notebook/vault.ts';
import { CopyButton } from '../shared/CopyButton.tsx';
import { hashOf } from './address.ts';
import { CHOICES, type Prefs } from './prefs.ts';

const LABELS = { view: 'View', sort: 'Order', kind: 'Files', window: 'Created' };
const WORDS: Record<string, string> = { Flat: 'All folders', MD: 'Notes' };
const wordOf = (key: string, choice: string) => {
  if (key === 'window') return choice === 'All' ? 'Any time' : `Past ${choice}`;
  if (key === 'kind' && choice === 'All') return 'All files';
  return WORDS[choice] ?? choice;
};

export type Tree = {
  root: string;
  /** The rows of each open folder that came, by its path. The list itself has the path "". */
  lists: ReadonlyMap<string, Rows>;
  isOpen: (path: string) => boolean;
  toggle: (path: string) => void;
  current: string | undefined;
};

function FileRow({ row, tree, withFolder }: { row: Row; tree: Tree; withFolder: boolean }) {
  const folder = withFolder ? row.path.slice(0, -row.name.length - 1) : '';
  const name = (
    <>
      <span className="name">{row.name}</span>
      {folder ? <span className="folder">{folder}</span> : null}
    </>
  );
  return (
    <div className="row">
      {row.canOpen ? (
        <a href={hashOf(row.path)} aria-current={row.path === tree.current ? 'page' : undefined}>
          {name}
        </a>
      ) : (
        <span className="closed" title="This type of file is not shown here">
          {name}
        </span>
      )}
      <CopyButton
        label="Copy path"
        name={`Copy path of ${row.name}`}
        text={`${tree.root}/${row.path}`}
      />
    </div>
  );
}

function FolderRow({ row, tree }: { row: Row; tree: Tree }) {
  const isOpen = tree.isOpen(row.path);
  return (
    <>
      <button
        type="button"
        className="folder-row"
        aria-expanded={isOpen}
        onClick={() => tree.toggle(row.path)}
      >
        {row.name}
      </button>
      {isOpen ? <FileList path={row.path} tree={tree} /> : null}
    </>
  );
}

export function FileList({
  path,
  tree,
  withFolder = false,
}: {
  path: string;
  tree: Tree;
  withFolder?: boolean;
}) {
  const list = tree.lists.get(path);
  if (!list) return <p className="about">Loading…</p>;
  const { rows, total } = list;
  if (!rows.length) return path ? <p className="about">No files</p> : null;
  return (
    <>
      <ul role="list">
        {rows.map((row) => (
          <li key={row.path}>
            {row.isFolder && path.endsWith('/') ? (
              <div className="row">
                <a href={hashOf(`${row.path}/`)}>{row.name}/</a>
              </div>
            ) : row.isFolder ? (
              <FolderRow row={row} tree={tree} />
            ) : (
              <FileRow row={row} tree={tree} withFolder={withFolder} />
            )}
          </li>
        ))}
      </ul>
      {total > rows.length ? (
        <p className="about">{`Only the first ${rows.length} of ${total} are shown.`}</p>
      ) : null}
    </>
  );
}

type Props = { tree: Tree; prefs: Prefs; choose: (key: string, choice: string) => void };

export function FilesView({ tree, prefs, choose }: Props) {
  const isEmpty = tree.lists.get('')?.rows.length === 0;
  return (
    <section className="files" aria-labelledby="files-title">
      <h1 id="files-title" tabIndex={-1}>
        Notebook
      </h1>
      <div className="choices">
        {(['view', 'sort', 'kind', 'window'] as const).map((key) => (
          <select
            key={key}
            id={`choose-${key}`}
            aria-label={LABELS[key]}
            value={prefs[key]}
            onChange={(e) => choose(key, e.currentTarget.value)}
          >
            {CHOICES[key].map((choice) => (
              <option key={choice} value={choice}>
                {wordOf(key, choice)}
              </option>
            ))}
          </select>
        ))}
      </div>
      {isEmpty ? (
        <p className="about">
          {prefs.window === 'All' ? 'No files' : `No files created in the past ${prefs.window}`}
        </p>
      ) : (
        <FileList path="" tree={tree} withFolder={prefs.view === 'Flat'} />
      )}
    </section>
  );
}
