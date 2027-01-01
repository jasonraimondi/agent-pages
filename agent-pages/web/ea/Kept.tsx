import { wordsAsked } from '../../answer.mjs';
import { answers } from './answers.ts';
import { dismissText, isCardOf, undismissed, type keptTexts } from './kept.ts';
import { KeptView } from './Kept.view.tsx';
export type KeptCard = ReturnType<typeof keptTexts>[number];
export function Kept({ card }: { card: KeptCard }) {
  const { id, key } = card;
  const answer = 'answer' in card ? card.answer : undefined;
  const now = answers.get(key);
  const isBack = now !== undefined && isCardOf(card, key, wordsAsked(now.kind, now.item));
  const dismiss = () => dismissText(answer, id);

  const status = (id && undismissed.get(id)) ?? (answer ? answer.saved || answer.editSaved : '');
  return <KeptView card={card} isBack={isBack} status={status} dismiss={dismiss} />;
}
