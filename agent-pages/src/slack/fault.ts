import * as Data from 'effect/Data';

/**
 * Why a look has no list. `slow` is over the time limit, `signedOut` out of Slack, `claudeSignedOut` out of Claude, `missing`
 * without a `claude`, `changed` with other tools than the two, `unconnected` without Slack, `searches` and `answer` with a
 * step that was not done as asked, `refused` when Claude gave an error, `ended` when it stopped, and `stopped` when we did.
 */
export type FaultKind =
  | 'slow'
  | 'signedOut'
  | 'claudeSignedOut'
  | 'missing'
  | 'changed'
  | 'unconnected'
  | 'searches'
  | 'answer'
  | 'refused'
  | 'ended'
  | 'stopped';

export class Fault extends Data.TaggedError('Fault')<{ kind: FaultKind }> {
  override get message() {
    return this.kind;
  }
}
