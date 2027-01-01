// Hands the desk of a full EA to a fresh one. The outcome file of a handover says which of the two has the desk.
import * as Effect from 'effect/Effect';
import * as desk from '../src/handover/desk.mts';
import type { Caller } from '../src/handover/place.mts';
import * as record from '../src/handover/record.mts';
import type { Ending, Handover, Outcome } from '../src/handover/record.mts';

export { Caller, isSameAgent, type Place, startOf } from '../src/handover/place.mts';
export { type Handover, type Holder, isMarked, type Outcome } from '../src/handover/record.mts';

export const readHandover = (dir: string): Handover | null => Effect.runSync(record.readHandover(dir));

export const writeHandover = (dir: string, hand: Handover): void => Effect.runSync(record.writeHandover(dir, hand));

export const updateHandover = (dir: string, h: number, more: Partial<Handover>): void => Effect.runSync(record.updateHandover(dir, h, more));

export const outcomesOf = (dir: string): Outcome[] => Effect.runSync(record.outcomesOf(dir));

export const takenOf = (dir: string): Outcome[] => outcomesOf(dir).filter(({ outcome }) => outcome === 'taken');

export const handoverOf = (dir: string): { hand: Handover; end: Outcome | undefined } | null => Effect.runSync(record.newestOf(dir));

export const damageOf = (dir: string): string | undefined => Effect.runSync(desk.damageOf(dir));

export const settle = (dir: string, hand: Handover, end: Ending): Outcome => Effect.runSync(record.settle(dir, hand, end));

export const setMark = (dir: string, h: number, mark: record.Mark): boolean => Effect.runSync(record.setMark(dir, h, mark));

export const placeOf = (dir: string, caller: Caller) => Effect.runSync(desk.placeOf(dir, caller));

export const refusalFor = (dir: string, caller: Caller): string | undefined => Effect.runSync(desk.refusalFor(dir, caller));

export const claimHandover = (dir: string, caller: Caller): Record<string, unknown> | null => Effect.runSync(desk.claimHandover(dir, caller));

export const takeDesk = (dir: string, caller: Caller, terminal: string | undefined): void => Effect.runSync(desk.takeDesk(dir, caller, terminal));

export const takerFrom = (dir: string, caller: Caller): string | undefined => Effect.runSync(desk.takerFrom(dir, caller));

export const claimOutcome = (dir: string, caller: Caller): Record<string, unknown> | null => Effect.runSync(desk.claimOutcome(dir, caller));

export const claimInPlace = (dir: string, caller: Caller, claim: () => object | null): object | null =>
  Effect.runSync(desk.claimInPlace(dir, caller, Effect.sync(claim)));

export const nextOfHandover = (dir: string, caller: Caller): desk.Next => Effect.runSync(desk.nextOfHandover(dir, caller));
