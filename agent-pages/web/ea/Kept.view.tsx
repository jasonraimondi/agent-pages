import { blocks, clipboardTypes } from '../../message.mjs';
import { AttachmentChips } from '../shared/AttachmentChips.tsx';
import { CopyButton } from '../shared/CopyButton.tsx';
import { elements, rich } from '../shared/messages.tsx';
import type { KeptCard } from './Kept.tsx';
export function KeptView({
  card,
  isBack,
  status,
  dismiss,
}: {
  card: KeptCard;
  isBack: boolean;
  status: React.ReactNode;
  dismiss: () => void;
}) {
  const { key, workstream, title, text, notes, message, attachments } = card;
  return (
    <article data-key={key}>
      <header>
        <h3>{rich(title)}</h3>
        <span className="from">{workstream}</span>
        <span className="tag">{isBack ? 'On the brief again' : 'No longer on the brief'}</span>
      </header>
      {text ? <p>{rich(text)}</p> : null}
      {notes.trim() ? (
        <>
          {' '}
          <div className="message">
            <header>
              <span className="whose">Your note</span>
              <CopyButton label="Copy" name="Copy your note" text={notes} />
            </header>
            <div className="formatted">
              <p>{notes}</p>
            </div>
          </div>
          <AttachmentChips attachments={attachments} notes={notes} />
        </>
      ) : null}{' '}
      {message ? (
        <div className="message">
          <header>
            <span className="whose">Message, edited by you</span>
            <CopyButton
              label="Copy"
              name="Copy the message"
              getTypes={() => clipboardTypes(message)}
            />
          </header>
          <div className="formatted">{elements(blocks(message))}</div>
        </div>
      ) : null}
      <footer>
        <div className="saved" role="status">
          {status}
        </div>{' '}
        <button type="button" aria-label={`Dismiss what you typed on “${title}”`} onClick={dismiss}>
          Dismiss
        </button>
      </footer>
    </article>
  );
}
