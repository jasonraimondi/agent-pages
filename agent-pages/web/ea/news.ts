import { announce } from '../shell/clipboard.ts';
import { notifyOnce } from '../shared/notifications.ts';
import { deskChannel, plural } from './desk.ts';
import { current } from './navigation.ts';
import { view } from './brief.ts';
import type { Card, BriefView } from './types.ts';

/** The server tells each open page of this too, with the same id. This page also learns of what came while it had no connection. */
export function notify(before: BriefView, fresh: Card[], count: number) {
  if (count === 0) return;
  // The server names the news after the brief that brought it, which a later one can have replaced before this page loads.
  const broughtBy = view!.newsIn! > before.n ? view!.newsIn : view!.n;
  void notifyOnce(
    `brief:${deskChannel}:${broughtBy}`,
    `${view!.title}: waiting on you`,
    {
      body: `${plural(count, 'item', 'items')} in ${fresh.map((ws) => ws.name).join(', ')}.`,
      tag: `brief:${deskChannel}`,
    },
    {
      isSeen: !document.hidden && fresh.some((ws) => ws.id === current),
      onClick: () => {
        location.hash = encodeURIComponent(fresh[0].id);
      },
    },
  );
}

const talksOf = ({ workstreams, questions = [] }: BriefView) => [
  ...workstreams.map(({ id, name, conversation }) => ({ id, name, lines: conversation?.lines })),
  ...questions,
];

let lastReply = -1;

/** Tells the user of what the EA wrote since the last view. A progress update is no reason to disturb him. */
export function tellReplies(isUpdate: boolean) {
  const known = lastReply;
  for (const ws of talksOf(view!)) {
    const replies = (ws.lines ?? []).filter(
      (line) => line.from === 'ea' && line.kind === 'message',
    );
    const newest = Math.max(-1, ...replies.map((line) => Number(line.id.slice(1))));
    lastReply = Math.max(lastReply, newest);
    if (!isUpdate || newest <= known) continue;
    announce(`Your EA replied in ${ws.name}`);
    void notifyOnce(
      `reply:${deskChannel}:${newest}`,
      `${ws.name}: your EA replied`,
      { body: view!.title, tag: `reply:${deskChannel}:${ws.id}` },
      {
        isSeen: !document.hidden && ws.id === current,
        onClick: () => {
          location.hash = encodeURIComponent(ws.id);
        },
      },
    );
  }
}
