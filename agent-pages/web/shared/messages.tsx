import { createElement, Fragment, type CSSProperties, type ReactNode } from 'react';
import { inline } from '../../message.mjs';
import { CopyButton } from './CopyButton.tsx';

type Row = { kind: 'added' | 'removed' | 'head' | ''; text: string };
export type Node =
  | string
  | {
      tag: string;
      children: Node[];
      diff?: Row[];
      href?: string;
      value?: number;
      start?: number;
      /** The name of another file of the notebook, which the page of the notebook turns into a link. */
      to?: string;
      isWiki?: boolean;
      className?: string;
      title?: string;
    };

/** Turns the nodes of message.mjs into elements. */
export const elements = (nodes: Node[]): ReactNode[] =>
  nodes.map((node, key) => {
    if (typeof node === 'string') return node;
    if (node.diff) return <Diff key={key} rows={node.diff} />;
    const { tag, children, ...attributes } = node;
    const leaves = tag === 'a' && !attributes.href?.startsWith('#');
    const props = leaves ? { ...attributes, target: '_blank', rel: 'noreferrer' } : attributes;
    return createElement(tag, { ...props, key }, ...(children.length ? [elements(children)] : []));
  });

/** Turns the marks an agent may write in a text (code, bold, a link) into elements. */
export const rich = (text: string) => elements(inline(text));

const SIGNS = { added: '+', removed: '-', '': ' ', head: '' };

export function Diff({ rows }: { rows: Row[] }) {
  return (
    <pre className="diff">
      {rows.map(({ kind, text }, key) => {
        const sign = SIGNS[kind];
        const indent: CSSProperties & { '--indent': number } = {
          '--indent': text.length - text.replace(/^ */, '').length,
        };
        return (
          <span key={key} className={`row ${kind}`} style={indent}>
            {sign ? (
              <span className="sign" aria-hidden="true">
                {sign}
              </span>
            ) : null}
            {kind && sign ? <span className="sr-only">{`${kind} `}</span> : null}
            {text}
          </span>
        );
      })}
    </pre>
  );
}

/** The document that a finished piece of work leaves for the next agent. `origin` says in a sentence where it comes from. */
export function Handoff({ href, path, origin }: { href: string; path: string; origin: string }) {
  const prompt = `Read the handoff at ${path} and carry out the work it describes. ${origin}

Check any state it mentions, such as branches and PRs, before acting on it. If it lists decisions for me, ask me those first, on the grill page.`;
  return (
    <>
      <p>
        <a href={href} target="_blank" rel="noreferrer">
          Read the handoff
        </a>{' '}
        <code>{path}</code>
      </p>
      <div className="handoff-actions">
        <CopyButton label="Copy file path" text={path} />
        <CopyButton label="Copy prompt for next agent" text={prompt} />
      </div>
    </>
  );
}

/** Says that no agent has read an answer yet. `message` is what the user gives an agent, or nothing while there is nothing to say. `children` come after it. */
export function UnreadLine({ message, children }: { message?: string; children?: ReactNode }) {
  // The empty region stays on the page, because a screen reader announces only what arrives in one it knows.
  return (
    <div className="unread">
      <span role="status">{message ? 'No agent has read this yet' : ''}</span>
      {message ? <CopyButton label="Copy message for an agent" text={message} /> : null}
      {children}
    </div>
  );
}

type Panel = {
  name: string;
  confidence?: string;
  answer: string;
  reason?: string;
  evidence: string[];
}[];

/** The answers of other agents to a question. */
export function PanelAnswers({ panel }: { panel: Panel }) {
  return (
    <ul className="panel">
      {panel.map((p, key) => (
        <li key={key}>
          <strong>{p.name}</strong>
          {p.confidence ? <span className={`conf ${p.confidence}`}>{p.confidence}</span> : ' '}
          {rich(p.answer)}
          {p.reason ? (
            <span className="why">
              {' — '}
              {rich(p.reason)}
            </span>
          ) : null}
          {p.evidence.map((e, i) => (
            <Fragment key={i}>
              {' '}
              <code>{e}</code>
            </Fragment>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** The names of the agents whose answer is this option. */
export const peerTags = (panel: Panel, label: string) =>
  panel
    .filter((p) => p.answer === label)
    .map((p, key) => (
      <span key={key} className="peer">
        {p.name}
      </span>
    ));
