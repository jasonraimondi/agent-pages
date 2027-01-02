import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { isRecord } from '../../http.ts';
import { cut, lineOf, runsOf, tidy } from '../../slack/line.ts';
import {
  conversationsOf,
  DAYS,
  type Look,
  MAX_READS,
  msOf,
  type Thread,
} from '../../slack/look.ts';
import type { App } from './app.ts';
import { contentOf, isAnswerOf, isNotice } from './content.ts';
import { readConversation } from './conversations.ts';
import { judge, type Judged } from './judge.ts';
import type { SlackMessage } from './methods.ts';
import { forModel } from './nameless.ts';
import { Requests } from './requests.ts';
import { MAX_NAME, searchAll } from './searches.ts';

const LOOK_MS = 90_000;
/** After this no request to Slack begins, so that the model has time left. */
export const SLACK_MS = 65_000;
const AT_ONCE = 3;
const MAX_NAMES = 12;

/** Runs `work` for each item, a few at a time in their order. One that fails gives null. */
const eachOrNull = <T, R, E, S>(items: T[], work: (item: T) => Effect.Effect<R, E, S>) =>
  Effect.forEach(items, (item) => work(item).pipe(Effect.orElseSucceed(() => null)), {
    concurrency: AT_ONCE,
  });

/** What code can tell of a conversation by its messages: its state, or what to ask the model. */
type Told =
  | { state: 'calm' | 'unread' }
  | {
      state: null;
      messages: Judged['messages'];
      /** With a part that the model does not see or cannot place, it can say that the conversation waits, but not that it does not. */
      isDoubtful: boolean;
    };

/** Whether somebody else changed a message after the user had answered below it, so that his answer can be to other words. */
function isChangedSince(answer: SlackMessage, messages: SlackMessage[], me: string): boolean {
  const changedAt = ({ edited }: SlackMessage) => Number(isRecord(edited) ? edited.ts : NaN);
  return messages.some(
    (message) =>
      message.user !== me &&
      message.edited != null &&
      Number(message.ts) < Number(answer.ts) &&
      !(changedAt(message) <= Number(answer.ts)),
  );
}

function tell(all: SlackMessage[], me: string, after: number): Told {
  const isAnswer = (message: SlackMessage) => isAnswerOf(me, message);
  const answer = all.findLast(isAnswer);
  const isChanged = answer !== undefined && isChangedSince(answer, all, me);
  if (all.at(-1) === answer) return { state: isChanged ? 'unread' : 'calm' };
  const messages = all
    .filter(({ ts }) => Number(ts) >= after)
    .map((message) => ({
      user: message.user ?? message.username ?? '',
      isAnswer: isAnswer(message),
      ...contentOf(message),
    }));
  // The model takes all that is from ME for an answer.
  const shown = messages.filter(({ user, isAnswer }) => isAnswer || user !== me);
  const forJudge = shown.at(-1)?.isAnswer === false ? forModel(shown, me) : null;
  if (!forJudge) return { state: 'unread' };
  const open = messages.slice(messages.findLastIndex(({ isAnswer }) => isAnswer) + 1);
  const isDoubtful = isChanged || open.some(({ user, isWhole }) => !isWhole || user === me);
  return { state: null, messages: forJudge, isDoubtful };
}

const nameOf = (name: string | null | undefined) => cut(tidy(name ?? ''), MAX_NAME) || 'Somebody';

/**
 * Looks at Slack once with the user's own app, for the user with the id `me`. Code makes the searches and reads the
 * conversations, and the model only judges.
 */
export const readWithApp = Effect.fnUntraced(function* (app: App, me: string, slackMs: number) {
  const at = yield* Clock.currentTimeMillis;
  const after = Math.floor(at / 1000) - DAYS * 24 * 60 * 60;
  const slack = new Requests(app, at + slackMs);
  const { hits, hasMore, hasWarning } = yield* searchAll(slack, me, after);
  const found = conversationsOf(hits, me);
  // A hit under his name can be from an app, so the conversations that he seems to have answered are read too.
  const answered = found.filter(({ isAnswered }) => isAnswered);
  const open = found.filter(({ isAnswered }) => !isAnswered);
  const picked = [...open.slice(0, MAX_READS), ...answered];
  const read = yield* eachOrNull(picked, (conversation) =>
    readConversation(slack, conversation, { hits, after, me }),
  );
  const isCut = read.includes(null);
  const isPaused = isCut && app.pausedUntil > (yield* Clock.currentTimeMillis);
  const keyProblem = isCut ? slack.keyProblem : undefined;
  const messagesIn = new Map(
    picked.map(({ id }, i) => [id, read[i]?.filter((message) => !isNotice(message))]),
  );

  const seen = found.map(({ id, last }) => {
    const messages = messagesIn.get(id);
    const other = messages?.findLast(({ user }) => user !== me) ?? last;
    const username = 'username' in other ? other.username : null;
    return { id, last, messages, ts: other.ts, user: other.user ?? '', username };
  });
  const names = new Map(hits.filter(({ from }) => from).map(({ user, from }) => [user, from]));
  const unnamed = seen.filter(({ user, username }) => user && !username && !names.has(user));
  const asked = [...new Set(unnamed.map(({ user }) => user))].slice(0, MAX_NAMES);
  const users = yield* eachOrNull(asked, (user) =>
    slack.ask('users.info', { user }, { mayWait: false }),
  );
  users.forEach((answer, i) => {
    const { profile, real_name, name } = answer?.user ?? {};
    names.set(asked[i], profile?.display_name || real_name || name || '');
  });

  const told = seen.map(({ id, messages }): Told & { id: string } => ({
    id,
    ...(messages ? tell(messages, me, after) : { state: 'unread' }),
  }));
  const unsettled = told.flatMap((one) => (one.state === null ? [one] : [])).slice(0, MAX_READS);
  const judged = unsettled.map((one, i) => ({ ref: `T${i + 1}`, ...one }));
  const questions = judged.map(({ ref, messages }): Judged => ({ ref, messages }));
  let unjudged: Look['unjudged'];
  const answers = questions.length
    ? yield* judge(questions, at + LOOK_MS - (yield* Clock.currentTimeMillis)).pipe(
        Effect.catchTag('Fault', ({ kind }) => {
          unjudged = kind;
          console.error(`slack: not judged, ${kind}`);
          return Effect.succeed([]);
        }),
      )
    : [];

  const raw = runsOf(
    questions.flatMap(({ messages }) => messages.map(({ text }) => text)).join('\n'),
  );
  const judgedState = (id: string): Pick<Thread, 'state' | 'line'> => {
    const one = judged.find((one) => one.id === id);
    const own = answers.filter(({ ref, waits }) => ref === one?.ref && typeof waits === 'boolean');
    const waiting = own.find(({ waits }) => waits);
    if (waiting) return { state: 'waits', line: lineOf(waiting.line, raw) };
    return { state: own.length && !one?.isDoubtful ? 'calm' : 'unread', line: null };
  };
  const threads = seen.map(({ id, last, ts, user, username }, i): Thread => {
    const { state } = told[i];
    return {
      id,
      from: nameOf(username || names.get(user)),
      at: msOf(ts),
      where: last.where,
      url: last.url,
      ...(state ? { state, line: null } : judgedState(id)),
    };
  });
  return {
    at,
    threads: threads.sort((a, b) => b.at - a.at),
    hasMore,
    isProven: true,
    hasWarning,
    ...(isPaused && { pausedUntil: app.pausedUntil }),
    ...(keyProblem && { keyProblem }),
    ...(unjudged && { unjudged }),
  } satisfies Look;
});
