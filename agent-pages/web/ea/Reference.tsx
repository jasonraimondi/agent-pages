import { clockTime, duration } from './conversation-types.ts';
import { openFolds } from './desk.ts';
import { past, toggleFold, loadPast } from './folds.ts';
import { view, viewAt } from './brief.ts';
import type { Card } from './types.ts';
import { ReferenceView, TasksView, PastAnswersView } from './Reference.view.tsx';

function fold(key: string) {
  return {
    open: openFolds.has(key),
    onToggle(e: React.ToggleEvent<HTMLDetailsElement>) {
      if (e.target === e.currentTarget) toggleFold(key)(e);
    },
  };
}

export function Reference({ ws }: { ws: Card }) {
  return <ReferenceView ws={ws} fold={(title) => fold(`${ws.id}/ref/${title}`)} />;
}

type Task = Card['tasks'][number];

/** How long a task is in work, from the stored briefs, so it also counts while no agent runs. */
function inWork({ since, changed }: NonNullable<Task['inWork']>, now: number) {
  const start = `In work for ${duration(now + performance.now() - viewAt - since)}, since ${clockTime(since)}.`;
  return changed > since
    ? `${start} The brief last changed it ${clockTime(changed)}.`
    : `${start} No update since.`;
}

export function Tasks({ ws, tasks }: { ws: Card; tasks: Task[] }) {
  const finished = tasks.filter((t) => t.state === 'done' || t.state === 'dropped');
  const left = tasks.filter((t) => !finished.includes(t));
  const dropped = finished.filter((t) => t.state === 'dropped').length;
  const done = finished.length - dropped;
  const foldKey = `${ws.id}/tasks/finished`;

  const row = (t: Task) => ({ ...t, age: t.inWork && view ? inWork(t.inWork, view.now) : null });
  return (
    <TasksView
      left={left.map(row)}
      finished={finished.map(row)}
      done={done}
      dropped={dropped}
      {...fold(foldKey)}
    />
  );
}

export function PastAnswers({ ws }: { ws: Card }) {
  if (!ws.past) return null;
  const { answers = [], unreadable = [], status } = past.get(ws.id) ?? {};
  const badge =
    ws.past.count || !ws.past.unreadable ? ws.past.count : `${ws.past.unreadable} unreadable`;
  const foldKey = `${ws.id}/past`;

  function onToggle(e: React.ToggleEvent<HTMLDetailsElement>) {
    if (e.target !== e.currentTarget) return;
    toggleFold(foldKey)(e);
    if (e.currentTarget.open && ws.past) void loadPast({ ...ws, past: ws.past });
  }
  return (
    <PastAnswersView
      id={ws.id}
      answers={answers}
      unreadable={unreadable}
      status={status}
      badge={badge}
      open={openFolds.has(foldKey)}
      onToggle={onToggle}
    />
  );
}
