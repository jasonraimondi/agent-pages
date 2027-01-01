import type { Shown } from '../../excerpt.ts';
import { diffRows } from '../../message.mjs';
import { FiguresView } from './Figures.view.tsx';
import { view } from './dialog.ts';
import type { MouseEvent } from 'react';

const isTall = (context: Shown) =>
  'picture' in context && context.picture.height > context.picture.width;

function figure(context: Shown) {
  const { caption } = context;
  if ('audio' in context || 'video' in context) {
    const kind = 'audio' in context ? 'audio' : 'video';
    const file = 'audio' in context ? context.audio : context.video;
    return { kind, file, caption } as const;
  }
  if ('picture' in context) {
    const onClick = (e: MouseEvent<HTMLAnchorElement>) => view(e, 'image', caption);
    return {
      kind: 'picture',
      picture: context.picture,
      tall: isTall(context),
      onClick,
      caption,
    } as const;
  }
  if ('html' in context) return { kind: 'html', file: context.html, caption } as const;
  if ('error' in context) return { kind: 'error', error: context.error, caption } as const;
  const diff = context.diff && diffRows(context.rows.map((row) => row.text));
  if (diff) {
    const count = (kind: string) => diff.filter((row) => row.kind === kind).length;
    return {
      kind: 'diff',
      diff,
      summary: `${count('added')} added, ${count('removed')} removed`,
      caption,
    } as const;
  }
  return { kind: 'code', rows: context.rows, caption } as const;
}

export type FigureData = ReturnType<typeof figure>;

/** The code, pictures, sounds, videos and HTML files that go with a text. A server from before pictures sends none for most texts. `item` names what they belong to. */
export function Figures({ item, contexts }: { item: string; contexts?: Shown[] }) {
  if (!contexts?.length) return null;
  const tall = contexts.filter(isTall);
  const isPair = tall.length === 2 && contexts.indexOf(tall[1]) === contexts.indexOf(tall[0]) + 1;
  return <FiguresView item={item} isPair={isPair} figures={contexts.map(figure)} />;
}
