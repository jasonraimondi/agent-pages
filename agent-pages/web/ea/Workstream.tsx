import type { STATUS } from './labels.ts';
import { useEffect } from 'react';
import { statusBesideCount, statusShown, waiting } from '../../answer.mjs';
import { clockTime } from './conversation-types.ts';
import { GROUPS, answersOf } from './answers.ts';
import { leaveWorkstream, putOffHere, unlinkThread, pressOf } from './presses.ts';
import { view } from './brief.ts';
import type { Card } from './types.ts';
import { WorkstreamView, ThreadsView } from './Workstream.view.tsx';

/** What the other pages hold about the sessions of a workstream, under one heading per page. */
function relatedLists(ws: Card) {
  const found = ws.sessions.flatMap(
    (s) => view?.related[s.terminal].map((r) => ({ ...r, by: s.name })) ?? [],
  );
  return [...Map.groupBy(found, (r) => r.page)];
}

export type WorkstreamProps = ReturnType<typeof workstreamProps>;

function workstreamProps(ws: Card) {
  const headingId = `${ws.id}/heading`;
  const own = answersOf(ws);
  const open = own.filter(waiting).length;
  const status: keyof typeof STATUS | null = statusBesideCount(statusShown(ws.status, own), open);
  const aside = own.filter((answer) => answer.isAside);
  const settled = own.filter((answer) => answer.kind === 'decision');
  const vetoes = settled.filter((answer) => answer.picked.length > 0).length;
  const related = relatedLists(ws);
  const links = ws.sources.filter((s) => 'url' in s);
  // Not whether one is open: the last answer would then move the picture.
  const hasItems = own.length > settled.length;

  const groups = GROUPS.map((group) => {
    const mine = own.filter((answer) => answer.kind === group.kind);
    const n = mine.filter(waiting).length;
    const inPlace = mine.filter((answer) => !answer.isAside || putOffHere.has(answer.key));
    return { ...group, n, inPlace };
  });
  return {
    ws,
    headingId,
    reportClass: ws.report?.startsWith('Done,') ? 'unproven' : undefined,
    open,
    status,
    aside,
    settled,
    vetoes,
    related,
    links,
    hasItems,
    groups,
    contexts: view?.contexts[ws.id],
  };
}

export function Workstream({ ws }: { ws: Card }) {
  useEffect(() => leaveWorkstream, []);
  return <WorkstreamView {...workstreamProps(ws)} />;
}

/** The Slack threads that the user linked to a card. */
export function Threads({ ws }: { ws: Card }) {
  const rows = ws.threads?.map(({ id, url }) => {
    const { isSaving, problem } = pressOf(`unlink/${ws.id}/${id}`, false);
    const name = `Slack thread, ${clockTime(Number(id.split('/')[1]) * 1000)}`;
    return {
      id,
      url,
      name,
      isSaving,
      problem,
      unlink: () => {
        if (!isSaving) void unlinkThread(ws, id);
      },
    };
  });
  return <ThreadsView rows={rows} />;
}
