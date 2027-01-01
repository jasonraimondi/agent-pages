import { Component, createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

const names = { class: 'className', for: 'htmlFor', tabindex: 'tabIndex', datetime: 'dateTime' };

function startAtEnd(field) {
  if (field?.value) field.setSelectionRange(field.value.length, field.value.length);
}

// React treats hidden as a boolean, which would keep Find from opening a round.
function searchable(part) {
  part?.setAttribute('hidden', 'until-found');
}

export function h(type, props, ...children) {
  if (typeof type === 'string' && props) {
    props = Object.fromEntries(Object.entries(props).map(([name, value]) => [names[name] ?? name, value]));
    if (type === 'textarea') props.ref = startAtEnd;
    if (props.hidden === 'until-found') {
      props.hidden = true;
      props.ref = searchable;
    }
    if (type === 'option') delete props.selected;
    // React derives change from click even when the click was canceled.
    if (props.checked != null && props.onClick) {
      const change = props.onChange;
      props.onChange = (e) => { if (!e.nativeEvent.defaultPrevented) change?.(e); };
    }
    // Native toggle does not bubble from a nested fold.
    const toggle = props.onToggle;
    if (toggle) props.onToggle = (e) => { if (e.target === e.currentTarget) toggle(e); };
  }
  return createElement(type, props, ...children);
}

// Without this, React empties the page when one part of it cannot be drawn. The next draw tries again.
class Shown extends Component {
  state = {};

  static getDerivedStateFromProps({ node }, state) {
    return node === state.node ? null : { node, hasFailed: false };
  }

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  render() {
    if (!this.state.hasFailed) return this.props.node;
    return createElement('div', { role: 'alert' },
      'This part of the page could not be shown. ',
      createElement('button', { type: 'button', onClick: () => location.reload() }, 'Reload'));
  }
}

const roots = new WeakMap();
export function render(node, box) {
  if (!roots.has(box)) {
    box.replaceChildren();
    roots.set(box, createRoot(box));
  }
  flushSync(() => roots.get(box).render(createElement(Shown, { node })));
}
