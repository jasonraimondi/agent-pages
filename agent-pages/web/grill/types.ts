import type { AttachmentView } from '../../attach.ts';
import type { Shown } from '../../excerpt.ts';
import type { Link, Links, Related } from '../../server.ts';
import type {
  Round as StoredRound,
  Question as StoredQuestion,
  Settled,
} from '../../src/rounds/round.ts';
import type { Session as StoredSession } from '../../src/rounds/sessions.ts';
import type { Unread } from '../../unread.ts';

export type { Settled };

export type QuestionData = Omit<StoredQuestion, 'context' | 'draft'> & {
  context: Shown[];
  draft: Omit<StoredQuestion['draft'], 'attachments'> & { attachments: AttachmentView[] };
};

export type RoundData = Omit<StoredRound, 'questions' | 'saves' | 'submitKey'> & {
  questions: QuestionData[];
  settledHeading: string;
  links: Partial<Links>;
};

export type Group = 'active' | 'done';
export type SessionRowData = Pick<StoredSession, 'id' | 'topic' | 'cwd' | 'repo' | 'branch'> & {
  agentPane: { label: string; address?: string } | null;
  group: Group;
  open: boolean;
  unanswered: number;
  links: Partial<Links> & { self: Link };
  unread?: Unread | null;
};
export type SessionData = SessionRowData &
  Pick<StoredSession, 'done'> & {
    related: (Related & { page: string })[];
    rounds: RoundData[];
  };

export function statusOf(error: unknown) {
  return error instanceof Error && 'status' in error && typeof error.status === 'number'
    ? error.status
    : undefined;
}

export function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function attachmentOf(value: unknown): AttachmentView {
  if (
    value &&
    typeof value === 'object' &&
    'kind' in value &&
    (value.kind === 'image' || value.kind === 'file') &&
    'marker' in value &&
    typeof value.marker === 'string' &&
    'name' in value &&
    typeof value.name === 'string' &&
    'path' in value &&
    typeof value.path === 'string' &&
    'href' in value &&
    typeof value.href === 'string'
  ) {
    return {
      kind: value.kind,
      marker: value.marker,
      name: value.name,
      path: value.path,
      href: value.href,
    };
  }
  throw new Error('the server did not return an attachment');
}

export function atEnd(field: HTMLTextAreaElement | null) {
  if (field?.value) field.setSelectionRange(field.value.length, field.value.length);
}
