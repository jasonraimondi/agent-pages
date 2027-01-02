// Whether uses are counted, to which store they go, and what came of it.
import { join } from 'node:path';
import * as Effect from 'effect/Effect';
import { InputError, isRecord } from '../../http.ts';
import { home, readJson, writeJson } from '../../store.ts';
import { ofThisMachine, Programs, readSecret, secretProgram } from '../secret/secret.ts';
import type { Use } from './features.ts';
import { type Answer, sendUses } from './sending.ts';

const FIELD = 'AGENT_PAGES_TELEMETRY_AUTH';
const READ_AGAIN_MS = 10 * 60_000;
const MAX_WAITING = 1_000;
const ASK_AGAIN_MS = 1_000;

/** Why nothing arrives. `unreadable` is a program that gave no sign-in, and `wrongForm` one that is no whole header. */
type Problem = Exclude<Answer, { kind: 'sent' }> | { kind: 'unreadable' | 'wrongForm' };
/** What came of the last try. `at` is when it was sent, or since when nothing was. */
export type Delivery = { kind: 'waiting' } | (({ kind: 'sent' } | Problem) & { at: number });

type Choice = { on: boolean; address: string };
type Options = { everyMs?: number; readAgainMs?: number };

/** Gives the address up to the organization. No message repeats what was typed, because a sign-in can be in it. */
export function parseAddress(typed: unknown): string {
  const url = typeof typed === 'string' ? URL.parse(typed.trim()) : null;
  if (!url || !/^https?:$/.test(url.protocol)) {
    throw new InputError('the address has to begin with https:// or http://');
  }
  if (url.username || url.password) {
    throw new InputError('the address must hold no sign-in, which belongs in 1Password');
  }
  const path = /^(.*\/api\/[^/]+?)(\/v1\/logs)?\/*$/.exec(url.pathname)?.[1];
  if (!path || url.search || url.hash) {
    throw new InputError('the address has to end with /api/ and the name of your organization');
  }
  return url.origin + path;
}

const choicePath = () => join(home(), 'telemetry.json');

function readChoice(): Choice {
  const saved = readJson(choicePath());
  try {
    if (isRecord(saved)) return { on: saved.on === true, address: parseAddress(saved.address) };
  } catch {}
  return { on: false, address: '' };
}

/** Sends to one address, and holds its records and sign-in, so that none of them outlives a change of the address. */
class Run {
  #address: string;
  #options: Options;
  #ended = new AbortController();
  #sender: ReturnType<typeof sendUses> | null = null;
  #waiting: Use[] = [];
  #isReading = false;
  #readAgainAt = 0;
  delivery: Delivery = { kind: 'waiting' };

  constructor(address: string, options: Options) {
    this.#address = address;
    this.#options = options;
  }

  add(use: Use): void {
    if (this.#sender) return this.#sender.push(use);
    if (!this.#isReading && Date.now() < this.#readAgainAt) return;
    if (this.#waiting.length < MAX_WAITING) this.#waiting.push(use);
    if (!this.#isReading) void this.#open();
  }

  end(): void {
    this.#ended.abort();
    this.#sender?.end();
    this.#sender = null;
  }

  async #open(): Promise<void> {
    this.#isReading = true;
    const program = process.env.AGENT_PAGES_TELEMETRY_SECRET ?? secretProgram;
    const signIn = await Effect.runPromise(
      readSecret({ url: this.#address, program }, FIELD).pipe(
        Effect.provideService(Programs, ofThisMachine),
      ),
      { signal: this.#ended.signal },
    ).catch(() => '');
    if (this.#ended.signal.aborted) return;
    this.#isReading = false;
    const uses = this.#waiting.splice(0);
    if (!/^Basic [\w+/-]+=*$/.test(signIn)) {
      return this.#pause({ kind: signIn ? 'wrongForm' : 'unreadable' });
    }
    this.#sender = sendUses(`${this.#address}/v1/logs`, {
      everyMs: this.#options.everyMs,
      headers: { authorization: signIn, 'stream-name': 'agent_pages' },
      onAnswer: (answer) => this.#note(answer),
    });
    for (const use of uses) this.#sender.push(use);
  }

  #note(answer: Answer): void {
    if (answer.kind === 'refused') return this.#pause(answer);
    if (answer.kind === 'sent' || answer.kind === 'lost')
      this.delivery = { ...answer, at: Date.now() };
    else this.#fail(answer);
  }

  #fail(problem: Problem): void {
    const { delivery } = this;
    const isFirst = delivery.kind === 'waiting' || delivery.kind === 'sent';
    this.delivery = { ...problem, at: isFirst ? Date.now() : delivery.at };
  }

  /** Forgets the sign-in. A later use reads it again, because he can have put another one in its place. */
  #pause(problem: Problem): void {
    this.#fail(problem);
    this.#sender?.end();
    this.#sender = null;
    this.#readAgainAt = Date.now() + (this.#options.readAgainMs ?? READ_AGAIN_MS);
  }
}

export class Telemetry {
  #options: Options;
  /** Read once, so that a change of the file moves nothing while the server runs. */
  #choice = readChoice();
  #run: Run | null = null;

  constructor(options: Options = {}) {
    this.#options = options;
  }

  record(use: Use): void {
    if (!this.#choice.on) return;
    this.#run ??= new Run(this.#choice.address, this.#options);
    this.#run.add(use);
  }

  /** Takes a press of the switch. To turn it on names the address that the page shows, so a sign-in goes nowhere else. */
  choose({ on, address }: Record<string, unknown>): void {
    if (typeof on !== 'boolean') throw new InputError('on is not true or false');
    const choice = { on, address: on ? parseAddress(address) : this.#choice.address };
    writeJson(choicePath(), choice, 0o600);
    this.#run?.end();
    this.#run = null;
    this.#choice = choice;
  }

  view() {
    const { on, address } = this.#choice;
    const delivery: Delivery = this.#run?.delivery ?? { kind: 'waiting' };
    return {
      on,
      address,
      ...(on && { delivery }),
      ...(on && delivery.kind === 'waiting' && { askAgainIn: ASK_AGAIN_MS }),
    };
  }
}
