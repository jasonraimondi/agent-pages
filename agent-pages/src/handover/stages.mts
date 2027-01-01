import type { Handover, Outcome } from './record.mts';

type Open = 'none' | 'asked' | 'offered';

/** How far one handover has come. In `offered` nobody may act on the desk. */
export type Stage = Open | 'taken' | 'called off';

export type Event = 'ask' | 'offer' | 'take' | 'call off';

/**
 * Each pair of a stage that is no end and an event is decided here. Of `take` and `call off` the first one holds.
 * No event stands for time: the server calls off an offer that nobody takes, as `moves.mts` says.
 */
const TABLE: Record<Open, Record<Event, Stage>> = {
  none: { ask: 'asked', offer: 'none', take: 'none', 'call off': 'none' },
  asked: { ask: 'asked', offer: 'offered', take: 'taken', 'call off': 'called off' },
  offered: { ask: 'offered', offer: 'offered', take: 'taken', 'call off': 'called off' },
};

const isOpen = (stage: Stage): stage is Open => Object.hasOwn(TABLE, stage);

/** Whether a handover was asked for and has no outcome yet. */
export const isUnderWay = (stage: Stage) => stage === 'asked' || stage === 'offered';

export const afterEvent = (stage: Stage, event: Event): Stage =>
  isOpen(stage) ? TABLE[stage][event] : stage;

/** The events that the files of a handover hold, the first one first. */
function eventsOf(hand: Handover | null, end: Outcome | undefined): Event[] {
  const events: Event[] = [];
  if (hand) events.push('ask');
  if (hand?.offeredAt) events.push('offer');
  if (end) events.push(end.outcome === 'taken' ? 'take' : 'call off');
  return events;
}

export const stageOf = (hand: Handover | null, end: Outcome | undefined): Stage =>
  eventsOf(hand, end).reduce(afterEvent, 'none');
