import type { Repository } from '../../ea/server.ts';
import { isMode, modesFor, NEW_MODES, type Draft } from './start-drafts.ts';
import { StartFormView } from './StartForm.view.tsx';

export function problemOf({ repository, card, cardName }: Draft, repositories: Repository[]) {
  const cards = repositories.find(({ key }) => key === repository)?.cards;
  if (!cards) return 'Pick a repository.';
  return card && !cards.some(({ id }) => id === card)
    ? `${cardName} is done or gone. Pick another card, or new work.`
    : '';
}

export type FormProps = {
  id: string;
  draft: Draft;
  isFree: boolean;
  isInWork?: boolean;
  repositories: Repository[];
  onChange: (change: Partial<Draft>) => void;
  onClose: () => void;
  onSubmit: () => void;
};

export function StartForm({
  id,
  draft,
  isFree,
  isInWork,
  repositories,
  onChange,
  onClose,
  onSubmit,
}: FormProps) {
  const { repository, card, mode, sent } = draft;
  const cards = repositories.find(({ key }) => key === repository)?.cards ?? [];
  const taken =
    isFree || sent
      ? ''
      : isInWork
        ? 'This thread is in work now. Your words are still here.'
        : 'This thread cannot start here.';
  const cannot = taken || (sent ? '' : problemOf(draft, repositories));

  function pick(next: string) {
    const cardName = cards.find((c) => c.id === next)?.name;
    onChange({
      card: next,
      cardName,
      ...(Boolean(next) !== Boolean(card) && { mode: modesFor(next)[0] }),
    });
  }

  return (
    <StartFormView
      id={id}
      draft={draft}
      repositories={repositories}
      cards={cards}
      taken={taken}
      cannot={cannot}
      onRepository={(value) =>
        onChange({ repository: value, card: '', cardName: '', mode: card ? NEW_MODES[0] : mode })
      }
      onCard={pick}
      onMode={(value) => {
        if (isMode(value)) onChange({ mode: value });
      }}
      onText={(text) => onChange({ text })}
      onClose={onClose}
      onSubmit={onSubmit}
    />
  );
}
