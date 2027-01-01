import { MODES } from '../ea/conversation-types.ts';
import { failedLine } from '../shared/failures.tsx';
import type { Repository } from '../../ea/server.ts';
import { modesFor, type Draft } from './start-drafts.ts';

const HINTS = {
  auto: 'Your EA reads the thread and does what your words ask, and no more.',
  plan: 'Your EA reads the thread and shows you a plan on the brief. Nothing gets built.',
};

export const fieldId = (id: string, name: string) => `start/${id}/${name}`;

type Props = {
  id: string;
  draft: Draft;
  repositories: Repository[];
  cards: Repository['cards'];
  taken: string;
  cannot: string;
  onRepository: (value: string) => void;
  onCard: (value: string) => void;
  onMode: (value: string) => void;
  onText: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
};

function startAtEnd(field: HTMLTextAreaElement | null) {
  if (field?.value) field.setSelectionRange(field.value.length, field.value.length);
}

export function StartFormView({
  id,
  draft,
  repositories,
  cards,
  taken,
  cannot,
  onRepository,
  onCard,
  onMode,
  onText,
  onClose,
  onSubmit,
}: Props) {
  const { repository, card, cardName, mode, text, sent, error, late } = draft;
  const field = (name: string) => fieldId(id, name);
  const hint = mode === 'auto' || mode === 'plan' ? HINTS[mode] : MODES[mode].hint;
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div className="choices">
        <label className="notes" htmlFor={field('repository')}>
          Repository
        </label>
        <select
          id={field('repository')}
          value={repository}
          disabled={Boolean(sent)}
          onChange={(e) => onRepository(e.currentTarget.value)}
        >
          {repositories.some(({ key }) => key === repository) ? null : (
            <option value={repository}>Pick one</option>
          )}
          {repositories.map(({ key, name }) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        <label className="notes" htmlFor={field('card')}>
          Work
        </label>
        <select
          id={field('card')}
          value={card}
          disabled={Boolean(sent)}
          onChange={(e) => onCard(e.currentTarget.value)}
        >
          <option value="">New work</option>
          {card && !cards.some((c) => c.id === card) ? (
            <option value={card}>{cardName}</option>
          ) : null}
          {cards.length ? (
            <optgroup label="A card that you have">
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </div>
      <label className="notes" htmlFor={field('text')}>
        Anything to add for your EA? You can leave this empty.
      </label>
      <textarea
        id={field('text')}
        ref={startAtEnd}
        rows={2}
        value={text}
        readOnly={Boolean(sent)}
        aria-describedby={field('error')}
        onInput={(e) => onText(e.currentTarget.value)}
      />
      <div className="composer-tools">
        <label>
          <span className="sr-only">Mode</span>
          <select
            id={field('mode')}
            aria-describedby={field('hint')}
            value={mode}
            disabled={Boolean(sent)}
            onChange={(e) => onMode(e.currentTarget.value)}
          >
            {modesFor(card).map((m) => (
              <option key={m} value={m}>
                {MODES[m].label}
              </option>
            ))}
          </select>
        </label>
        {sent ? null : text.trim() ? (
          taken ? (
            <button type="button" onClick={onClose}>
              Discard
            </button>
          ) : null
        ) : (
          <button type="button" onClick={onClose}>
            Close
          </button>
        )}
        <button
          type="submit"
          className="primary"
          aria-disabled={sent || cannot ? 'true' : undefined}
        >
          {sent ? 'Sending…' : card ? 'Link to card' : 'Start work'}
        </button>
      </div>
      <p id={field('hint')} className="notes">
        {hint}
      </p>
      <p id={field('error')} className="notes" role="status">
        {late && sent
          ? failedLine(late, true)
          : error || cannot
            ? failedLine(error || cannot)
            : null}
      </p>
    </form>
  );
}
