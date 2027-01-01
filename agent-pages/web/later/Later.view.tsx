import { inline } from '../../message.mjs';
import { ConnectionBanner } from '../shared/ConnectionBanner.tsx';
import type { Status } from '../shared/events.ts';
import { elements } from '../shared/messages.tsx';
import type { Group } from './groups.ts';

const KINDS = { action: 'To do', question: 'To answer', concern: 'Concern', decision: undefined };

type Node = Parameters<typeof elements>[0][number];

/** A row is a link already, so a link in its text is only text. */
const unlinked = (nodes: Node[]): Node[] =>
  nodes.flatMap((node) =>
    typeof node === 'string'
      ? [node]
      : node.tag === 'a'
        ? unlinked(node.children)
        : [{ ...node, children: unlinked(node.children) }],
  );
const text = (value: string) => elements(unlinked(inline(value)));

function dayOf(at: string) {
  const date = new Date(at);
  const isThisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString('en', {
    month: 'long',
    day: 'numeric',
    ...(isThisYear ? {} : { year: 'numeric' }),
  });
}

function Row({ row }: { row: Group['items'][number] }) {
  return (
    <li>
      <a href={row.href}>
        <span className="title">{text(row.title)}</span>
        {row.text ? <span className="text">{text(row.text)}</span> : null}
        <span className="facts">
          <span>{row.workstream}</span>
          <span>{KINDS[row.kind]}</span>
          {row.at ? (
            <span>
              put off <time dateTime={row.at}>{dayOf(row.at)}</time>
            </span>
          ) : null}
          {row.isOld ? <span>older brief</span> : null}
        </span>
      </a>
    </li>
  );
}

function List({ groups, loadError }: Pick<Props, 'groups' | 'loadError'>) {
  if (!groups)
    return (
      <p className="about" role="status">
        {loadError ? `This cannot be shown now: ${loadError}. Trying again…` : 'Loading…'}
      </p>
    );
  if (!groups.length)
    return (
      <p className="about">
        Nothing is put off. Press “Later” on an item of a brief to put it here.
      </p>
    );
  return (
    <>
      <p className="about">You put these off, in all repositories. None of them waits on you.</p>
      {groups.map(({ key, name, items }) => (
        <section key={key} aria-labelledby={key}>
          <h2 id={key}>{name}</h2>
          <ul role="list">
            {items.map((row) => (
              <Row key={row.href} row={row} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

type Props = {
  groups: Group[] | null;
  loadError: string;
  status: Status;
  updateAvailable: boolean;
};

export function LaterView({ groups, loadError, status, updateAvailable }: Props) {
  return (
    <>
      <ConnectionBanner
        status={status}
        hasContent={false}
        isUnsaved={false}
        updateAvailable={updateAvailable}
      />
      <div className={groups?.length === 0 ? 'put-off empty' : 'put-off'}>
        <h1 tabIndex={-1}>Later</h1>
        <List groups={groups} loadError={loadError} />
      </div>
    </>
  );
}
