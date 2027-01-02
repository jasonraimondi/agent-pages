import { useState } from 'react';
import { answered, conflicts, keepsSent, locked, ready, waiting } from '../../answer.mjs';
import { openFolds, plural } from './desk.ts';
import { toggleFold } from './folds.ts';
import { talk, goToTickets, toggleTickets } from './messages.ts';
import { GROUPS, answers, overall, answersOf } from './answers.ts';
import { dropped, keptTexts } from './kept.ts';
import { pressOf, setParallel } from './presses.ts';
import { current, goToMessage, goToWaiting, goToNext } from './navigation.ts';
import { view } from './brief.ts';
import {
  ea,
  startError,
  closeError,
  isClosing,
  startedAt,
  offlineLoad,
  problem,
  closeOld,
  requestStart,
} from './loading.ts';
import {
  lastSent,
  sentOn,
  typedAtSubmit,
  refused,
  sending,
  isSlow,
  waitsFor,
  anyUnsaved,
  allUploads,
  hasNoteToSubmit,
  refusal,
  pressSubmit,
  submit,
} from './submit.ts';
import { connectionStatus, updateAvailable } from './events.ts';
import { BriefView, ParallelView } from './Brief.view.tsx';
import { meter, handoverLine } from './meter.ts';

// The status whose mark a state of the EA borrows. A state that asks nothing of the user has none.
const EA_MARKS: Record<string, string> = {
  starting: 'in-progress',
  handover: 'in-progress',
  stuck: 'unread',
  failed: 'blocked',
  refused: 'blocked',
  unknown: 'unread',
};

const NOTHING_TO_SUBMIT = 'Nothing to submit yet. Pick an option or write a note.';

function useBrief() {
  const all = [...answers.values()];
  const open = all.filter(waiting);
  const done = all.filter(ready).length;
  const hasConflict = conflicts(overall).length > 0 || all.some((a) => conflicts(a).length > 0);
  const uploads = allUploads();
  const from = view?.workstreams.filter((ws) => answersOf(ws).some(ready)) ?? [];
  const noted = hasNoteToSubmit() && conflicts(overall).length === 0;
  // The note goes with a submission, so without anything to submit it would only wait. It stays while it holds something.
  const toAnswer =
    view !== null &&
    (open.length > 0 ||
      done > 0 ||
      hasConflict ||
      anyUnsaved() ||
      uploads.length > 0 ||
      overall.input.notes.trim() !== '' ||
      overall.attachments.length > 0 ||
      overall.uploadError !== '' ||
      document.activeElement?.id === 'overall-notes');
  const isTold = sending || (lastSent !== null && sentOn === view?.n);
  const isReady = done > 0 || noted;
  const cleared = all.filter(keepsSent).length;
  const hasBlank = all.some(
    (answer) =>
      answer.kind !== 'decision' &&
      !answer.later &&
      !locked(answer) &&
      !answered(answer) &&
      !keepsSent(answer),
  );
  const clearedStays = cleared
    ? `${plural(cleared, 'cleared answer stays', 'cleared answers stay')} as sent.`
    : '';
  const blanks = [hasBlank ? 'Blank items stay open.' : '', clearedStays];
  const isWaiting = sending && isSlow;
  const isEmpty = !sending && !isReady && !hasConflict && uploads.length === 0;
  const [isToldEmpty, setToldEmpty] = useState(false);
  if (isToldEmpty && !isEmpty) setToldEmpty(false);
  const saysEmpty = isToldEmpty && isEmpty && !refused;
  const told = isWaiting
    ? waitsFor
    : refused
      ? refusal()
      : isReady
        ? null
        : saysEmpty
          ? [lastSent, NOTHING_TO_SUBMIT].filter(Boolean).join(' ')
          : lastSent;
  const left = talk
    .typed()
    .filter((id) => typedAtSubmit.some((typed) => (view?.folded?.[typed] ?? typed) === id));
  const isStarting = ea?.state === 'starting';
  const isUnread = Boolean(view?.unread?.late.length);
  const hasNews =
    isTold ||
    refused ||
    (isUnread && !isStarting) ||
    (isStarting && startedAt === 'bar') ||
    cleared > 0 ||
    left.length > 0;
  function goToTyped(e: React.MouseEvent) {
    e.preventDefault();
    goToMessage(left[0]);
  }
  const parts = GROUPS.map(
    (g) => [open.filter((answer) => answer.kind === g.kind).length, g] as const,
  )
    .filter(([n]) => n > 0)
    .map(([n, g]) => plural(n, g.one, g.many))
    .join(', ');

  const startEa = (place: string) => requestStart(place, isStarting);

  // A second try stands beside the text that says what went wrong, and stays there while it runs.
  const isRetry = isStarting ? startedAt === 'retry' : ea?.state !== 'none';

  const activeWs = view?.workstreams.find((ws) => ws.id === current) ?? null;
  const kept = keptTexts();
  const handover = ea?.handover && handoverLine(ea.handover);
  return {
    view,
    open,
    done,
    noted,
    isReady,
    toAnswer,
    lastSent,
    from,
    isWaiting,
    refused,
    blanks,
    isTold,
    uploads,
    saysEmpty,
    told,
    clearedStays,
    left,
    isStarting,
    isUnread,
    hasNews,
    goToTyped,
    parts,
    startEa,
    isRetry,
    activeWs,
    kept,
    handover,
    connectionStatus,
    updateAvailable,
    offlineLoad,
    problem,
    goToWaiting,
    current,
    goToTickets,
    ea,
    startedAt,
    isClosing,
    closeOld,
    closeError,
    toggleTickets,
    goToNext,
    isEmpty,
    sending,
    pressSubmit,
    isUnsaved: anyUnsaved() || dropped.size > 0,
    mark: startError
      ? 'blocked'
      : ea?.state === 'none' && isUnread
        ? 'unread'
        : ea && EA_MARKS[ea.state],
    stateText: startError || ea?.text,
    memory: view?.links.ea ? meter(view) : null,
    ticketsOpen: openFolds.has('tickets'),
    savedOpen: openFolds.has('saved'),
    toggleSaved: toggleFold('saved'),
    onSubmit: isEmpty ? () => setToldEmpty(!refused) : submit,
  };
}

export type BriefProps = ReturnType<typeof useBrief>;

export function Brief() {
  const props = useBrief();
  return <BriefView {...props} />;
}

export function Parallel() {
  const { isOn, isSaving, problem } = pressOf('parallel', view?.parallel);
  return (
    <ParallelView
      isOn={isOn ?? false}
      isSaving={isSaving}
      problem={problem}
      onClick={(e) => {
        if (isSaving) e.preventDefault();
      }}
      onChange={(e) => {
        if (!e.nativeEvent.defaultPrevented) void setParallel(e.currentTarget.checked);
      }}
    />
  );
}
