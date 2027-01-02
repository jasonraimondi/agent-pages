import { Component, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { ShownView } from './Shown.view.tsx';

type Props = { node: ReactNode };
type State = { node: ReactNode; hasFailed: boolean };

/** Without this, React empties the page when one part of it cannot be drawn. The next draw tries again. */
export class Shown extends Component<Props, State> {
  state: State = { node: undefined, hasFailed: false };

  static getDerivedStateFromProps({ node }: Props, state: State): State | null {
    return node === state.node ? null : { node, hasFailed: false };
  }

  static getDerivedStateFromError(): Pick<State, 'hasFailed'> {
    return { hasFailed: true };
  }

  render() {
    return this.state.hasFailed ? <ShownView reload={() => location.reload()} /> : this.props.node;
  }
}

const roots = new WeakMap<Element, Root>();

export function render(node: ReactNode, box: Element | null) {
  if (!box) throw new TypeError('Missing render container');
  let root = roots.get(box);
  if (!root) {
    box.replaceChildren();
    root = createRoot(box);
    roots.set(box, root);
  }
  const current = root;
  flushSync(() => current.render(<Shown node={node} />));
}
