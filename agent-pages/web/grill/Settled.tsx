import { useRef, type ChangeEvent, type FormEvent } from 'react';
import { changed, leave, reasonId, savedLine, settledCard, showsInput } from './cards.ts';
import { isOpen } from './state.ts';
import type { RoundData, Settled as Decision } from './types.ts';
import { SettledView } from './Settled.view.tsx';

export function Settled({ round, s }: { round: RoundData; s: Decision }) {
  const card = settledCard(round, s);
  const open = isOpen(round);
  const showInput = showsInput(round, card);
  const { vetoed, reason } = showInput ? card.input : s.veto;
  const field = useRef<HTMLInputElement>(null);
  const wordsId = `s-${round.n}-${s.id}-words`;
  function toggle(e: ChangeEvent<HTMLInputElement>) {
    changed(card, { vetoed: e.currentTarget.checked }, 0);
    if (card.input.vetoed) field.current?.focus();
  }
  return (
    <SettledView
      s={s}
      wordsId={wordsId}
      id={reasonId(round, s)}
      open={open}
      showInput={showInput}
      vetoed={vetoed}
      reason={reason}
      field={field}
      toggle={toggle}
      card={card}
      saved={showInput ? savedLine(card) : ''}
      write={(e: FormEvent<HTMLInputElement>) =>
        changed(card, { reason: e.currentTarget.value }, 600)
      }
      leaveField={() => leave(card)}
    />
  );
}
