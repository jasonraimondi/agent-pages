import { memo } from 'react';
import { inline, noteBlocks } from '../../message.mjs';
import type { Note } from '../../src/notebook/vault.ts';
import { CopyButton } from '../shared/CopyButton.tsx';
import { elements } from '../shared/messages.tsx';
import { Shown } from '../shared/render.tsx';
import { FileList, type Tree } from './Files.view.tsx';
import { linked } from './links.ts';

const PROPERTIES = /^---\r?\n([^]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** A long note takes time to read, so it is drawn again only when it changed. */
const Text = memo(function Text({ note }: { note: Note }) {
  if (!note.path.endsWith('.md')) return <pre className="plain">{note.text}</pre>;
  const properties = PROPERTIES.exec(note.text);
  const text = properties ? note.text.slice(properties[0].length) : note.text;
  return (
    <>
      {properties ? (
        <details className="properties">
          <summary>Properties</summary>
          <p>{elements(linked(inline(properties[1], true, true), note))}</p>
        </details>
      ) : null}
      {elements(linked(noteBlocks(text), note))}
    </>
  );
});

type Props = { path: string; note: Note | null; problem: string; tree: Tree };

export function NoteView({ path, note, problem, tree }: Props) {
  const isFolder = path.endsWith('/');
  const plainPath = isFolder ? path.slice(0, -1) : path;
  const parts = plainPath.split('/');
  const name = parts.pop();
  const file = `${tree.root}/${plainPath}`;
  return (
    <article className="note" aria-labelledby="note-title">
      <a className="back" href="#/">
        ← Notebook
      </a>
      <p className="where">{parts.join('/')}</p>
      <h1 id="note-title" tabIndex={-1}>
        {name}
      </h1>
      {tree.root ? (
        <div className="tools">
          <CopyButton label="Copy path" text={file} />
          <a className="obsidian" href={`obsidian://open?path=${encodeURIComponent(file)}`}>
            Obsidian ↗
          </a>
        </div>
      ) : null}
      <div className="text">
        {problem ? (
          <p className="about" role="status">
            {problem}
          </p>
        ) : isFolder ? (
          <FileList path={path} tree={tree} />
        ) : note ? (
          <Shown node={<Text note={note} />} />
        ) : (
          <p className="about" role="status">
            Loading…
          </p>
        )}
        {note?.isCut ? (
          <p className="about">The file is longer. Only its beginning is shown.</p>
        ) : null}
      </div>
    </article>
  );
}
