/** How each event that ends a round is written down. */
export const ENDS = { submit: 'submitted', abort: 'aborted', close: 'closed' } as const;
export type End = keyof typeof ENDS;

/** What the file of a round says of it. */
export type Status = 'open' | (typeof ENDS)[End];

/** `delivered` is an ended round that a `wait` has claimed, which a file of its own says. */
export type Stage = Status | 'delivered';

/** `ask` adds questions, and `save` changes what the user entered. */
export type RoundEvent = 'ask' | 'save' | End | 'claim';

/** An event that is not listed is refused. Questions that an ended round refuses start the next one. */
const TABLE: Record<Stage, Partial<Record<RoundEvent, Stage>>> = {
  open: { ask: 'open', save: 'open', ...ENDS },
  submitted: { claim: 'delivered' },
  aborted: { claim: 'delivered' },
  closed: { claim: 'delivered' },
  delivered: {},
};

/** A file can hold a status that this version does not know, and such a round takes nothing. */
export const afterEvent = (stage: Stage, event: RoundEvent): Stage | undefined =>
  TABLE[stage]?.[event];
