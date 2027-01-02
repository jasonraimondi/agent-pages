import type { MouseEvent } from 'react';
import { changedInput, conflicts, keepMine, newerAnswer, takeNewer } from '../../answer.mjs';
import { ConflictBanner } from '../shared/ConflictBanner.tsx';
import type { Card } from './cards.ts';
import { draw } from './draw.tsx';
import { state } from './state.ts';

/** Lets the user choose between his unsaved input and the newer answer of another page. */
export function Conflict({ card, name }: { card: Card; name: string }) {
  if (conflicts(card).length === 0) return null;
  function choose(settle: (card: Card) => void, e?: MouseEvent<HTMLButtonElement>) {
    const box = e?.currentTarget.parentElement?.parentElement;
    settle(card);
    card.draft.outdate();
    card.saved = '';
    state.refused = null;
    if (changedInput(card).length) card.draft.changed(0);
    else card.draft.cancel();
    draw();
    [document.getElementById(card.field), box?.querySelector('input')]
      .find((field) => field?.checkVisibility())
      ?.focus();
  }
  return (
    <ConflictBanner
      name={name}
      newer={newerAnswer(card)}
      onKeepMine={(e?: MouseEvent<HTMLButtonElement>) => choose(keepMine, e)}
      onTakeTheirs={(e?: MouseEvent<HTMLButtonElement>) => choose(takeNewer, e)}
    />
  );
}
