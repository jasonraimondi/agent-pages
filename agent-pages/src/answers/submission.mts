import { type Attachment, isAttachment } from '../../attach.mts';
import { type Approval, settledKey } from '../../ea/brief.mts';
import { isMessage, type Message } from '../../ea/conversation.mts';
import { isRecord } from '../../http.mts';

export type SentWorkstream = {
  id: string;
  answers: {
    id: string;
    escalated: boolean;
    selected: string[];
    notes: string;
    skipped: false;
    unclear?: true;
    attachments?: Attachment[];
    /** The final text of a comment for a ticket or of a new ticket, only when the user approved it. */
    approved?: Approval;
    /** His edit of such a text, only when he did not approve it. */
    message?: string;
  }[];
  concerns: { id: string; response: string | null; notes: string; attachments?: Attachment[] }[];
  /** `message` is the user's text, only when they edited the agent's. */
  actions: {
    id: string;
    done: boolean;
    notes: string;
    message?: string;
    attachments?: Attachment[];
  }[];
  /** Left out when there are none. */
  vetoes?: { id: string; decision: string; reason: string }[];
};
export type Submission = {
  submittedAt: string;
  notes: string;
  attachments?: Attachment[];
  workstreams: SentWorkstream[];
  /** What the user wrote in a conversation. Such a submission has no notes and answers no item. */
  message?: Message;
  /** Tells an agent whose skill does not know messages what one is. */
  howToAnswer?: string;
};
export type ClaimedSubmission = { n: number; brief: number } & Submission;
/** The file of a submission. `key` names the request that sent it, and `brief` the brief that it answers. */
export type Stored = { brief: number; key?: string; submission: Submission };

const isListOf = <T,>(value: unknown, fits: (one: unknown) => one is T): value is T[] =>
  Array.isArray(value) && value.every(fits);
const isText = (value: unknown) => typeof value === 'string';
export const isStringList = (value: unknown): value is string[] => isListOf(value, isText);
const hasFiles = ({ attachments }: Record<string, unknown>) =>
  attachments === undefined || isListOf(attachments, isAttachment);

const isReply = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) && isText(value.id) && isText(value.notes) && hasFiles(value);

const isSentWorkstream = (ws: unknown): ws is SentWorkstream =>
  isRecord(ws) &&
  isText(ws.id) &&
  isListOf(ws.actions, isReply) &&
  ws.actions.every(({ message }) => message === undefined || isText(message)) &&
  isListOf(ws.answers, isReply) &&
  ws.answers.every(({ selected }) => isStringList(selected)) &&
  isListOf(ws.concerns, isReply) &&
  ws.concerns.every(({ response }) => response === null || isText(response)) &&
  (ws.vetoes === undefined ||
    (Array.isArray(ws.vetoes) &&
      ws.vetoes.every((veto) => isRecord(veto) && isText(veto.id) && isText(veto.reason))));

const isSubmission = (value: unknown): value is Submission =>
  isRecord(value) &&
  isText(value.submittedAt) &&
  value.submittedAt !== '' &&
  hasFiles(value) &&
  isListOf(value.workstreams, isSentWorkstream) &&
  (value.message === undefined || isMessage(value.message));

export const isStored = (value: unknown): value is Stored =>
  isRecord(value) && Number.isInteger(value.brief) && isSubmission(value.submission);

/** What a submission says on a workstream, by the key of each item. */
export const answersIn = (ws: SentWorkstream): [string, object][] => [
  ...[...ws.actions, ...ws.answers, ...ws.concerns].map((answer): [string, object] => [
    `${ws.id}/${answer.id}`,
    answer,
  ]),
  ...(ws.vetoes ?? []).map((veto): [string, object] => [settledKey(ws, veto), veto]),
];
