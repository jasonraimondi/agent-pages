import { agentHasOther, editable, edited, locked, messageText } from '../../answer.mjs';
import { clipboardTypes, hasHidden, mentionsIn, withoutHidden } from '../../message.mjs';
import { readTicket, writeTicket } from '../../new-ticket.mjs';
import { changed } from './answers.ts';
import { view } from './brief.ts';
import { toggleEdit } from './choices.ts';
import { leaveField, savedClass, savedLine } from './conflicts.ts';
import { openFolds } from './desk.ts';
import { toggleNewerFold } from './folds.ts';
import { MessageView } from './Message.view.tsx';
import { DECLINES } from './submit.ts';
import type { Answer } from './types.ts';
/** The text of an item that he can edit: the message of an action, or what a question drafts for Linear. */
export function Message({ answer }: { answer: Answer }) {
  const { key, item, edit, editing } = answer;
  const { draft } = item;
  const offered: string | undefined = editable(item);
  const isNew = draft !== undefined && 'title' in draft;
  const [noun, name] = isNew
    ? ['ticket', 'New ticket in Linear']
    : draft
      ? ['comment', `Comment on ${draft.ticket}`]
      : ['message', 'Message'];
  const ifEmpty = draft
    ? 'Empty. Write a comment, or finish editing to get the drafted one back'
    : 'Empty, so the agent’s text stays';
  const isEdited = edited(answer);
  const text: string = messageText(answer);
  const newer = isEdited && edit?.newer && !locked(answer);
  const field = `${key}/message`;
  const toggle = `${key}/edit`;
  // The newer comment of a draft is in sight until he folds it, because his edit is what a pick would post.
  const newerFold = draft ? `${key}/newer/${offered}` : `${key}/newer`;
  const isNewerOpen = openFolds.has(newerFold) !== Boolean(draft);
  const agentHas = agentHasOther(answer) ? `${key}/agent-has` : undefined;
  const empty = editing && edit?.text.trim() === '';
  const mayBePosted =
    draft &&
    !locked(answer) &&
    !answer.sent?.unclear &&
    answer.sent?.picked.some((label) => !DECLINES.includes(label));
  const ticket = isNew ? readTicket(edit?.text ?? text) : undefined;
  const mentions = draft ? mentionsIn(text) : [];

  function change(next: Answer['edit'], delay: number) {
    changed(answer, { edit: next }, delay, 'edit');
  }
  const toggleField = () => toggleEdit(answer, editing, isEdited, isNew, field);
  function toggleNewer(e: React.ToggleEvent<HTMLDetailsElement>) {
    if (e.target === e.currentTarget && e.currentTarget.open !== isNewerOpen)
      toggleNewerFold(newerFold);
  }
  function undo() {
    change(null, 0);
    document.getElementById(toggle)?.focus();
  }

  function update(next: string, delay: number) {
    change({ text: next, newer: edit?.newer ?? false }, delay);
  }
  function type({ currentTarget: { value } }: React.FormEvent<HTMLTextAreaElement>) {
    update(ticket ? writeTicket({ ...ticket, text: value }) : value, 600);
  }
  return (
    <MessageView
      draft={draft}
      editing={editing}
      field={field}
      toggle={toggle}
      noun={noun}
      label={isEdited ? `${name}, edited by you` : empty ? ifEmpty : name}
      canUndo={isEdited && !locked(answer)}
      canChange={Boolean(view?.links.edit) && !locked(answer)}
      agentHas={agentHas}
      mayBePosted={Boolean(mayBePosted)}
      newer={Boolean(newer)}
      offered={offered}
      isNewerOpen={isNewerOpen}
      ticket={ticket}
      text={text}
      value={ticket ? ticket.text : (edit?.text ?? text)}
      mentions={mentions}
      hiddenChars={Boolean(draft && !locked(answer) && hasHidden(text))}
      removeHidden={() => update(withoutHidden(text), 0)}
      toggleField={toggleField}
      undo={undo}
      toggleNewer={toggleNewer}
      update={update}
      type={type}
      leave={leaveField(answer)}
      getTypes={() => clipboardTypes(messageText(answer))}
      savedClass={savedClass(answer.draft)}
      saved={savedLine(answer, 'edit')}
    />
  );
}
