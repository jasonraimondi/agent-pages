import type { Note } from '../../src/notebook/vault.ts';
import type { Node } from '../shared/messages.tsx';
import { decoded, hashOf } from './address.ts';

type Element = Exclude<Node, string>;

const dead = (children: Node[]): Element => ({
  tag: 'span',
  className: 'dead',
  title: 'This link leads to nothing',
  children: [...children, { tag: 'span', className: 'sr-only', children: [' (leads to nothing)'] }],
});

/** The links came as JSON, so a name such as `constructor` would give what every object has. */
const addressIn = (links: Record<string, string>, name: string) =>
  Object.hasOwn(links, name) ? links[name] : undefined;

function link({ to = '', isWiki, children }: Element, { path, links }: Note): Element {
  const at = to.indexOf('#');
  const name = at < 0 ? to : to.slice(0, at);
  const heading = at < 0 ? '' : decoded(to.slice(at + 1));
  const found = name === '' ? path : addressIn(isWiki ? links.wiki : links.files, name.trim());
  return found ? { tag: 'a', href: hashOf(found, heading), children } : dead(children);
}

/** Gives each link to another file its address, also a path in code that names one. */
export const linked = (nodes: Node[], note: Note): Node[] =>
  nodes.map((node) => {
    if (typeof node === 'string') return node;
    if (node.to !== undefined) return link(node, note);
    const [only] = node.children;
    const found =
      node.tag === 'code' && typeof only === 'string' && addressIn(note.links.files, only);
    if (found) return { tag: 'a', href: hashOf(found), children: [node] };
    // The code of a block stays as it is, and a link holds no other link.
    return node.tag === 'pre' || node.tag === 'a'
      ? node
      : { ...node, children: linked(node.children, note) };
  });
