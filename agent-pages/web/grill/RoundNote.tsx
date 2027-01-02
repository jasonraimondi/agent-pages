import type { FormEvent } from 'react';
import { changed, leave, noteCard, roundNoteId, savedLine, showsInput } from './cards.ts';
import { isOpen } from './state.ts';
import type { RoundData } from './types.ts';
import { RoundNoteView } from './RoundNote.view.tsx';

export function RoundNote({ round }: { round: RoundData }) {
  const card = noteCard(round);
  if (!card) return null;
  const id = roundNoteId(round);
  const open = isOpen(round);
  const showInput = showsInput(round, card);
  const { notes } = showInput ? card.input : round;
  return (
    <RoundNoteView
      id={id}
      notes={notes}
      open={open}
      hidden={!showInput && notes.trim() === ''}
      card={card}
      saved={showInput ? savedLine(card) : ''}
      write={(e: FormEvent<HTMLTextAreaElement>) =>
        changed(card, { notes: e.currentTarget.value }, 600)
      }
      leaveField={() => leave(card)}
    />
  );
}
