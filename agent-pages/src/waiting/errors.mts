import * as Data from 'effect/Data';
import { formatWaiter, type LiveWaiter, type Target } from './record.mts';

export class WaitRuns extends Data.TaggedError('WaitRuns')<{
  target: Target;
  waiters: readonly LiveWaiter[];
}> {
  override get message() {
    return `a wait already runs on this ${this.target}: ${this.waiters.map(formatWaiter).join(', ')}; leave this ${this.target} to that session, or pass --replace if it is gone or is your own`;
  }
}

export class StartUnknown extends Data.TaggedError('StartUnknown')<{
  waiter: LiveWaiter;
}> {
  override get message() {
    return `cannot verify start time of ${formatWaiter(this.waiter)}; stop pid ${this.waiter.pid} manually and retry`;
  }
}

export class LockBusy extends Data.TaggedError('LockBusy')<{
  name: string;
  path: string;
}> {
  override get message() {
    return `timed out waiting for ${this.name} ${this.path}`;
  }
}

export class TerminalGone extends Data.TaggedError('TerminalGone')<{
  terminal: string;
}> {
  override get message() {
    return `this wait took nothing, because its terminal ${this.terminal} is gone from Herdr. If you still read this, run it again with HC_TERMINAL_ID= before the command`;
  }
}
