import type { Shown } from '../../excerpt.ts';
import type { Link, Related } from '../../server.ts';
import type { Unread } from '../../unread.ts';
import {
  attachmentOf,
  type QuestionData,
  type RoundData,
  type SessionData,
  type SessionRowData,
} from './types.ts';

function unreadable(): never {
  throw Object.assign(new Error('the answer of the server cannot be read'), { status: 0 });
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return unreadable();
  return Object.fromEntries(Object.entries(value));
}

function text(value: unknown) {
  return typeof value === 'string' ? value : unreadable();
}

function number(value: unknown) {
  return typeof value === 'number' ? value : unreadable();
}

function flag(value: unknown) {
  return typeof value === 'boolean' ? value : unreadable();
}

function list<T>(value: unknown, read: (item: unknown) => T): T[] {
  return Array.isArray(value) ? value.map(read) : unreadable();
}

function linkOf(value: unknown): Link {
  const { href, method } = object(value);
  if (method !== 'GET' && method !== 'POST') return unreadable();
  return { href: text(href), method };
}

function linksOf(value: unknown) {
  return Object.fromEntries(
    Object.entries(object(value)).map(([key, link]) => [key, linkOf(link)]),
  );
}

function unreadOf(value: unknown): Unread | null {
  if (value == null) return null;
  const { late, askAgainIn, message } = object(value);
  return { late: list(late, number), askAgainIn: number(askAgainIn), message: text(message) };
}

function rowOf(value: unknown): SessionRowData {
  const { id, topic, cwd, repo, branch, group, open, unanswered, agentPane, links, unread } =
    object(value);
  if (group !== 'active' && group !== 'done') return unreadable();
  const pane = agentPane == null ? null : object(agentPane);
  return {
    id: text(id),
    topic: text(topic),
    cwd: text(cwd),
    repo: repo == null ? null : text(repo),
    branch: branch == null ? null : text(branch),
    group,
    open: flag(open),
    unanswered: number(unanswered),
    agentPane: pane && {
      label: text(pane.label),
      address: pane.address === undefined ? undefined : text(pane.address),
    },
    links: { ...linksOf(links), self: linkOf(object(links).self) },
    unread: unreadOf(unread),
  };
}

export const sessionsOf = (value: unknown) => list(value, rowOf);

function visualFile(value: unknown) {
  const { href, width, height } = object(value);
  return { href: text(href), width: number(width), height: number(height) };
}

function contextOf(value: unknown): Shown {
  const context = object(value);
  const caption = text(context.caption);
  if ('audio' in context)
    return { caption, rows: [], audio: { href: text(object(context.audio).href) } };
  if ('video' in context) return { caption, rows: [], video: visualFile(context.video) };
  if ('picture' in context) return { caption, rows: [], picture: visualFile(context.picture) };
  if ('html' in context)
    return { caption, rows: [], html: { href: text(object(context.html).href) } };
  if ('error' in context) return { caption, error: text(context.error) };
  const rows = list(context.rows, (value) => {
    const { n, text: line, hit } = object(value);
    return { n: n === null ? null : number(n), text: text(line), hit: flag(hit) };
  });
  return { caption, rows, diff: context.diff === true ? true : undefined };
}

function questionOf(value: unknown): QuestionData {
  const q = object(value);
  const { selected, notes, unclear, attachments } = object(q.draft);
  return {
    id: text(q.id),
    header: q.header == null ? '' : text(q.header),
    question: text(q.question),
    context: list(q.context, contextOf),
    multiSelect: flag(q.multiSelect),
    escalated: flag(q.escalated),
    draft: {
      selected: list(selected, text),
      notes: text(notes),
      unclear: flag(unclear),
      attachments: list(attachments, attachmentOf),
    },
    options: list(q.options, (value) => {
      const { label, description, recommended } = object(value);
      return {
        label: text(label),
        description: description == null ? '' : text(description),
        recommended: flag(recommended),
      };
    }),
    panel: list(q.panel, (value) => {
      const { name, answer, confidence, reason, evidence } = object(value);
      return {
        name: text(name),
        answer: text(answer),
        confidence: text(confidence),
        reason: text(reason),
        evidence: list(evidence, text),
      };
    }),
  };
}

function roundOf(value: unknown): RoundData {
  const round = object(value);
  const { status } = round;
  if (status !== 'open' && status !== 'submitted' && status !== 'aborted' && status !== 'closed')
    return unreadable();
  return {
    n: number(round.n),
    title: text(round.title),
    status,
    notes: text(round.notes),
    closeNote: round.closeNote == null ? undefined : text(round.closeNote),
    blanksStayOpen: round.blanksStayOpen === true ? true : undefined,
    settledHeading: text(round.settledHeading),
    links: linksOf(round.links),
    questions: list(round.questions, questionOf),
    settled: list(round.settled, (value) => {
      const { id, decision, reason, veto } = object(value);
      const { vetoed, reason: vetoReason } = object(veto);
      return {
        id: text(id),
        decision: text(decision),
        reason: text(reason),
        veto: { vetoed: flag(vetoed), reason: text(vetoReason) },
      };
    }),
  };
}

function relatedOf(value: unknown): Related & { page: string } {
  const { title, href, status, open, page } = object(value);
  return {
    title: text(title),
    href: text(href),
    status: text(status),
    open: flag(open),
    page: text(page),
  };
}

export function sessionOf(value: unknown): SessionData {
  const session = object(value);
  const done = session.done == null ? null : object(session.done);
  return {
    ...rowOf(session),
    done: done && {
      handoff: done.handoff == null ? null : text(done.handoff),
      at: number(done.at),
    },
    related: list(session.related, relatedOf),
    rounds: list(session.rounds, roundOf),
  };
}
