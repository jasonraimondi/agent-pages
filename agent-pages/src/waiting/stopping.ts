type Open = 'running' | 'asked' | 'killed';

/** How far the stop of another wait has come. `outlived` is one that even SIGKILL did not end in time. */
export type Stopping = Open | 'gone' | 'unverified' | 'outlived';

export type StopEvent = 'foundAlive' | 'foundGone' | 'startUnknown' | 'timeRanOut';

export type Signal = 'SIGTERM' | 'SIGKILL';

/** Each pair of a state that is no end and an event is decided here. */
const TABLE: Record<Open, Record<StopEvent, Stopping>> = {
  running: {
    foundAlive: 'asked',
    foundGone: 'gone',
    startUnknown: 'unverified',
    timeRanOut: 'running',
  },
  asked: {
    foundAlive: 'asked',
    foundGone: 'gone',
    startUnknown: 'unverified',
    timeRanOut: 'killed',
  },
  killed: {
    foundAlive: 'killed',
    foundGone: 'gone',
    startUnknown: 'killed',
    timeRanOut: 'outlived',
  },
};

export const isOpen = (state: Stopping): state is Open => Object.hasOwn(TABLE, state);

export const afterEvent = (state: Stopping, event: StopEvent): Stopping =>
  isOpen(state) ? TABLE[state][event] : state;

/** What a process is sent on the way into a state, and how long it then has to end. */
export const sentOn: Partial<Record<Stopping, { signal: Signal; ms: number }>> = {
  asked: { signal: 'SIGTERM', ms: 2_000 },
  killed: { signal: 'SIGKILL', ms: 500 },
};
