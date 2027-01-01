import { ready, statusShown, waiting } from '../../answer.mjs';
import { talk, goToTickets } from './messages.ts';
import { answersOf } from './answers.ts';
import { toggleStar, isStarred, pressOf } from './presses.ts';
import { current } from './navigation.ts';
import { view, isDone } from './brief.ts';
import type { Card } from './types.ts';
import { TabsView, TabView, StarView } from './Tabs.view.tsx';

export function Star({ ws }: { ws: Card }) {
  const { isOn = false, isSaving, problem } = pressOf(`star/${ws.id}`, isStarred(ws));
  return (
    <StarView
      ws={ws}
      isOn={isOn}
      isSaving={isSaving}
      problem={problem}
      toggle={(event) => toggleStar(ws, isSaving, isOn, event)}
    />
  );
}

export function Tab({ ws }: { ws: Card }) {
  const own = answersOf(ws);
  const open = own.filter(waiting).length;
  const done = own.filter(ready).length;
  const late = talk.late(ws);
  const status = statusShown(ws.status, own);
  return (
    <TabView
      ws={ws}
      open={open}
      done={done}
      status={status}
      message={late ? talk.stateText(late) : null}
      active={ws.id === current}
      unread={view?.unread?.workstreams.includes(ws.id)}
      star={Boolean(view?.links.star && !isDone(ws) && ws.status !== 'off')}
    />
  );
}

export function Tabs() {
  if (!view) return null;
  const done = view.workstreams.filter(isDone);
  const open = done.flatMap(answersOf).filter(waiting).length;
  return (
    <TabsView
      active={view.workstreams.filter((ws) => !isDone(ws))}
      done={done}
      open={open}
      goToTickets={goToTickets}
    />
  );
}
