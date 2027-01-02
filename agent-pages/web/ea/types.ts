import type { Shown } from '../../excerpt.ts';
import type { ReactNode } from 'react';
import type { Workstream, BriefQuestion } from '../../ea/brief.ts';
import type { OffBrief } from '../../ea/conversation.ts';
import type { Desk, Asked, Kept } from '../../src/answers/desk.ts';
import type { AgentPane } from '../../hosts.ts';
import type { Memory } from '../../ea/memory.ts';
import type { Related, Links } from '../../server.ts';
import type { Unread } from '../../unread.ts';
import type { EaState, HandoverNews } from '../../ea/launch.ts';
import type { Upload } from '../shared/uploads.ts';
import type { AttachmentView } from '../../attach.ts';
import type { emptyAnswer } from '../../answer.mjs';
import type { autosave } from '../shared/autosave.ts';
import type { BriefView as TalkView, Place, TicketWork, Work } from './conversation-types.ts';

export type Card = Pick<
  Workstream,
  | 'id'
  | 'name'
  | 'actions'
  | 'questions'
  | 'concerns'
  | 'settled'
  | 'headline'
  | 'nextStep'
  | 'progress'
> & {
  tasks: (Workstream['tasks'][number] & {
    after: string[];
    inWork?: { since: number; changed: number };
  })[];
  sessions: (Workstream['sessions'][number] & { address?: string })[];
  sources: (Workstream['sources'][number] & { href: string })[];
  report?: string;
  handoff?: { path: string; href: string };
  status: Workstream['status'] | 'talk' | 'request' | 'off' | 'left';
  threads?: { id: string; url: string }[];
  conversation?: Work['conversation'];
  tickets?: TicketWork['tickets'];
  isTicketCard?: boolean;
  past?: { count: number; unreadable?: number; href: string };
};
type OffCard = Omit<OffBrief, 'conversation'> & { conversation: NonNullable<Work['conversation']> };
export type ExtraCard = OffCard | { id: string; name: string; status: 'off' };
export type BriefView = Pick<Desk, 'notes' | 'drafts' | 'sent' | 'undone'> &
  Pick<TalkView, 'maxMessage' | 'ticketPlaces' | 'saved' | 'questions' | 'lostLines'> & {
    n: number;
    title: string;
    now: number;
    summary: string;
    asOf?: string;
    oldest?: string | null;
    agentPane?: Pick<AgentPane, 'host' | 'id' | 'label'> & { address?: string };
    contexts: Record<string, Shown[]>;
    kept?: (Omit<Kept, 'attachments'> & { attachments?: AttachmentView[] })[];
    related: Record<string, (Related & { page: string })[]>;
    newsIn?: number;
    workstreams: Card[];
    offBrief?: OffCard[];
    links: Links;
    ticketWork?: Record<string, string>;
    ticketPlace?: Place;
    folded?: Record<string, string>;
    unread: (Unread & { workstreams: string[] }) | null;
    attachments?: AttachmentView[];
    starred: string[];
    later: string[];
    parallel?: boolean;
    submitKeys?: string[];
  };
export type Agent = EaState & {
  memory?: Memory | null;
  quiet?: string[];
  handover?: HandoverNews & { links?: Links };
};
export type Item = Asked['item'] & { draft?: BriefQuestion['draft'] };
export type Dropped = {
  name: string;
  brief: number;
  typed: Record<string, string>;
  words: { title: string; text: string };
  workstream: string;
  base: Record<string, unknown[]>;
  keptAt?: number;
  isDismissed?: boolean;
};
export type Draft = ReturnType<typeof autosave>;
type Target = {
  saved: ReactNode;
  uploadError: string;
  uploads: Set<Upload>;
  failed: { name: string }[];
  attachments: AttachmentView[];
};
export type Answer = Omit<
  ReturnType<typeof emptyAnswer>,
  'item' | 'sent' | 'held' | 'attachments'
> &
  Target & {
    key: string;
    kind: Asked['kind'];
    item: Item;
    sent: Desk['sent'][string] | null;
    held: Record<string, unknown>;
    draft: Draft;
    editSaved: ReactNode;
    savedTarget: string;
    isSubmitted?: boolean;
    isAside?: boolean;
    opened?: boolean;
    typesReason?: boolean;
    pressed?: string | null;
    clearedAt?: number;
    changedAt?: number;
    n?: number;
    badge?: 'New' | 'Updated' | null;
    dropped?: Dropped;
  };
export type DroppedAnswer = Answer & { dropped: Dropped };
export type Note = Target & {
  input: { notes: string };
  known: { notes: string };
  confirmedAt: { notes?: number };
  base: Record<string, unknown[]>;
  held: Record<string, unknown>;
  unsure: boolean;
  savedAt?: never;
  editSaved?: never;
  draft?: never;
};
export type Submission = { key: string; keys: string[]; notes: string; content: string; at: Date };
export type Refusal = {
  why: string;
  status?: number;
  failedAt: number;
  isByServer: boolean;
  failures?: { name: string }[];
};
