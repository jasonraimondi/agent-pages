import type { Decision } from '../../ea/brief.ts';
import { rich } from '../shared/messages.tsx';
import { atEnd } from './atEnd.ts';
import { ItemConflict } from './Conflicts.tsx';
import type { Answer } from './types.ts';
type Props = {
  answer: Answer;
  item: Decision['item'];
  isLocked: boolean;
  kept: boolean;
  vetoed: boolean;
  box: string;
  field: string;
  words: string;
  toggle: React.ChangeEventHandler<HTMLInputElement>;
  type: React.FormEventHandler<HTMLTextAreaElement>;
  change: () => void;
  leave: () => void;
  saved: React.ReactNode;
  savedClass: string;
};
export function SettledView({
  answer,
  item,
  isLocked,
  kept,
  vetoed,
  box,
  field,
  words,
  toggle,
  type,
  change,
  leave,
  saved,
  savedClass,
}: Props) {
  const { key, notes, badge } = answer;
  return (
    <li data-answer={key} className={vetoed ? 'vetoed' : undefined}>
      {isLocked ? (
        <span className="veto">Vetoed</span>
      ) : (
        <label className="veto">
          <input
            type="checkbox"
            id={box}
            aria-describedby={words}
            checked={vetoed}
            onChange={toggle}
          />
          Veto
        </label>
      )}
      <div>
        <span id={words}>
          <span className="decision">{rich(item.decision)}</span>
          {item.reason ? (
            <span className="why">
              {' — '}
              {rich(item.reason)}
            </span>
          ) : null}
        </span>
        {badge ? (
          <>
            {' '}
            <span className="tag">{badge}</span>
          </>
        ) : null}
        {isLocked ? (
          <div className="sent">
            <span>{notes.trim() ? `✓ Sent. Your reason: ${notes.trim()}` : '✓ Sent'}</span>
            <button type="button" id={`${key}/change`} onClick={change}>
              Change
            </button>
          </div>
        ) : null}
        {kept ? (
          <div className="sent">
            Your sent veto stays. To take it back, write a note to your EA below.
          </div>
        ) : null}
        {!vetoed && !kept && notes.trim() ? (
          <div className="sent">Not vetoed, so Submit does not send your reason.</div>
        ) : null}
      </div>
      <textarea
        ref={atEnd}
        id={field}
        rows={1}
        placeholder="Why veto it? (optional)"
        aria-label="Why veto it?"
        aria-describedby={words}
        hidden={isLocked || !(vetoed || notes || answer.typesReason)}
        value={notes}
        onInput={type}
        onBlur={leave}
      ></textarea>
      <div className={savedClass} aria-live="polite">
        {saved}
      </div>
      <ItemConflict answer={answer} name={item.decision} field={field} />
    </li>
  );
}
