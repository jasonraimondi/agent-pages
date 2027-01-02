import { useEffect, useRef } from 'react';
import type { Talk } from './conversation.ts';
import { ASK, type AskedQuestion } from './conversation-types.ts';
import { deliveryOf, pendingRows } from './ConversationParts.tsx';
import { QuestionsView, QuestionView } from './Questions.view.tsx';

/** The questions about no card, each with its answer. */
export function Questions(talk: Talk) {
  const view = talk.getView();
  const questions = view?.questions ?? [];
  const pending = pendingRows(talk, ASK);
  if (!talk.linkOf() || !(questions.length || pending.length)) return null;
  return (
    <QuestionsView
      talk={talk}
      open={questions.filter(({ isAnswered }) => !isAnswered).length + pending.length}
      pending={pending}
      shown={questions.filter((question) => !talk.isRead(question))}
      folded={questions.filter((question) => talk.isRead(question))}
      lost={Boolean(view?.lostLines)}
    />
  );
}

/** An answer counts as read once its end was on the screen. */
export function Question({ talk, question }: { talk: Talk; question: AskedQuestion }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!question.isAnswered || !end.current) return undefined;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) talk.markRead(question);
    });
    seen.observe(end.current);
    return () => seen.disconnect();
  }, [talk, question]);
  return (
    <QuestionView
      id={`${question.id}/question`}
      name={question.name}
      lines={question.lines.map((line) => deliveryOf(talk, line))}
      end={end}
    />
  );
}
