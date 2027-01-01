import * as Effect from 'effect/Effect';
import { HttpError, InputError } from '../../http.mts';
import { ofThisMachine, Programs } from '../secret/secret.mts';
import { ANSWER_MS, Api } from './api.mts';
import { choiceOf, readChoices, saveChoice } from './choices.mts';
import {
  afterFailure,
  afterNews,
  type GoodNews,
  isHeld,
  type Problem,
  RETRY_MS,
} from './problem.mts';
import {
  type Answer,
  MAX_TICKETS,
  parseTeams,
  parseTickets,
  type Team,
  TEAMS,
  TICKETS,
} from './tickets.mts';

/** A page that opens gets an answer no older than this. */
const FRESH_MS = 60_000;
/** How often a page that stays open asks. */
const READ_EVERY_MS = 2 * 60_000;
/** How long the numbers of a page count that asks no more. One that stays open asks more often. */
const NAMED_MS = 5 * 60_000;
const REFRESH_EVERY_MS = 10_000;

const run = <A, E>(effect: Effect.Effect<A, E, Programs>): Promise<A> =>
  Effect.runPromise(Effect.provideService(effect, Programs, ofThisMachine));

/** How far `at` is from now. It can lie ahead, because the clock can be set back. */
const sinceOrUntil = (at: number) => Math.abs(Date.now() - at);

/**
 * The tickets of the user in Linear, for each tenant that he turned it on for. It only reads, and keeps the tickets and
 * the key in memory. It reads when a page asks and what it has is old, so nothing is read while no page is open.
 * Nothing here waits for Linear but `loadTeams`, and `tell` gets the name of each page that asked once there is news.
 */
export class Linear {
  #tell: (page: string) => void;
  #pages = new Set<string>();
  /** The tenant and the ticket numbers of each page that names some, the page that asked last at the end. */
  #named = new Map<string, { key: string; numbers: string[]; at: number }>();
  /** The numbers that Linear answered with an error the last time. Which of them it was is not known. */
  #refused: { at: number; numbers: Set<string> } | null = null;
  #api = new Api();
  #teams: { at: number; all: Team[] } | null = null;
  #last: (Answer & { at: number; teams: Set<string>; named: Set<string> }) | null = null;
  #problem: Problem | null = null;
  #failures = 0;
  #isReading = false;
  #askedAt = 0;

  constructor(tell: (page: string) => void) {
    this.#tell = tell;
  }

  isOn = (key: string): boolean => choiceOf(key).on;

  /** What the settings of a tenant show. `teams` holds only the picked ones until Linear has named them all. */
  settings(key: string) {
    const { on, isLocal, teams: picked } = choiceOf(key);
    const all = this.#teams?.all ?? [];
    const isIn = (teams: Team[], { id }: Team) => teams.some((team) => team.id === id);
    const isOld = !this.#teams || sinceOrUntil(this.#teams.at) >= FRESH_MS;
    return {
      on,
      ...(isLocal && { isLocal }),
      teams: [...all, ...picked.filter((team) => !isIn(all, team))].map((team) => ({
        ...team,
        isPicked: isIn(picked, team),
      })),
      hasTeams: this.#teams !== null,
      problem: this.#problem,
      canLoadTeams: on && isOld && !this.#isHeld(),
    };
  }

  /** Turns Linear on or off for a tenant, takes files on this Mac in its place, or picks one team. It stays off without a key that works. */
  async choose(
    key: string,
    { on, isLocal, team: id, isPicked }: Record<string, unknown>,
  ): Promise<void> {
    if (typeof on === 'boolean') {
      if (on && !(await this.#hasKey())) return;
      const { teams } = choiceOf(key);
      saveChoice(key, { on, ...(!on && isLocal === true && { isLocal }), teams });
    } else if (typeof id === 'string' && typeof isPicked === 'boolean') {
      const choice = choiceOf(key);
      const team = [...(this.#teams?.all ?? []), ...choice.teams].find((team) => team.id === id);
      if (!team) throw new HttpError(404, 'no such team');
      const others = choice.teams.filter((team) => team.id !== id);
      saveChoice(key, { ...choice, teams: isPicked ? [...others, team] : others });
    } else {
      throw new InputError('"on", or "team" and "isPicked", must be set');
    }
    this.#news();
  }

  /** Reads the key again, because the user says that it is there now. */
  async check(): Promise<void> {
    this.#noteKey(await run(this.#api.readKeyAgain()), 'keyChecked');
    this.#teams = null;
    this.#news();
  }

  /** Asks Linear for the teams that the key can see, for the settings of a tenant that has it on. */
  async loadTeams(key: string): Promise<void> {
    if (!this.isOn(key) || this.#isHeld()) return;
    try {
      this.#teams = { at: Date.now(), all: await run(this.#api.ask(TEAMS, {}, parseTeams)) };
      this.#note('teamsRead');
    } catch (err) {
      this.#fail(err);
    }
  }

  /**
   * What the server knows now of the tickets of a tenant, and of those that `page` names in `linked`. When that is old it
   * asks Linear, and tells `page` later.
   */
  tickets(
    key: string,
    page: string,
    { refresh = false, linked }: { refresh?: boolean; linked?: string[] } = {},
  ) {
    this.#pages.add(page);
    if (linked) {
      this.#named.delete(page);
      this.#named.set(page, { key, numbers: linked, at: Date.now() });
    }
    const numbers = linked ?? [];
    const teams = choiceOf(key).teams;
    const picked = new Set(teams.map(({ id }) => id));
    const known = () => (this.#last && picked.isSubsetOf(this.#last.teams) ? this.#last : null);
    const canRefresh = teams.length > 0 && !this.#isHeld();
    const wait = REFRESH_EVERY_MS - sinceOrUntil(this.#askedAt);
    if (refresh && wait > 0 && this.#problem?.kind === 'silent') {
      this.#problem = { kind: 'silent', until: Math.min(this.#problem.until, Date.now() + wait) };
    }
    const lacksSome = () => numbers.some((number) => !known()?.named.has(number));
    const isDue = refresh
      ? wait <= 0
      : this.#isDue(known()?.at) || (lacksSome() && wait <= 0 && this.#isDue());
    if (canRefresh && !this.#isReading && isDue) void this.#read();
    const now = Date.now();
    const last = known();
    return {
      teams: teams.map(({ name }) => name),
      tickets:
        last?.tickets
          .filter(({ team }) => picked.has(team))
          .map(({ team: _team, changedAt: _changedAt, ...ticket }) => ticket) ?? null,
      linked: numbers.flatMap((number) => {
        const ticket = last?.linked.get(number);
        return ticket ? [{ number, ...ticket }] : [];
      }),
      /** Whether a state that is not in `linked` can still come with the next answer. */
      isAsking: lacksSome() && !this.#problem,
      hasMore: last?.hasMore ?? false,
      readAt: last?.at ?? null,
      isReading: this.#isReading,
      /** Whether the next try is as near as a refresh can bring it. */
      isSoon:
        teams.length > 0 &&
        this.#problem?.kind === 'silent' &&
        this.#problem.until - now <= REFRESH_EVERY_MS,
      problem: this.#problem,
      now,
      askAgainIn: teams.length
        ? this.#askAgainIn(now, last?.at, lacksSome() ? wait : undefined)
        : undefined,
      canRefresh,
    };
  }

  #isHeld = () => isHeld(this.#problem, Date.now());

  #isDue(readAt = 0): boolean {
    if (this.#problem && 'until' in this.#problem) return Date.now() >= this.#problem.until;
    return sinceOrUntil(readAt) >= FRESH_MS;
  }

  /** `wait` is how long tickets that Linear was not asked for have to wait. */
  #askAgainIn(now: number, readAt = now, wait = Infinity): number | undefined {
    // The page hears of the answer, unless its connection was lost at that moment.
    if (this.#isReading) return ANSWER_MS;
    if (!this.#problem) return Math.max(Math.min(readAt + READ_EVERY_MS - now, wait), 0);
    return 'until' in this.#problem ? Math.max(this.#problem.until - now, 0) : undefined;
  }

  #news(): void {
    for (const page of this.#pages) this.#tell(page);
  }

  async #read(): Promise<void> {
    const choices = readChoices();
    const teams = [
      ...new Set(
        Object.values(choices)
          .filter(({ on }) => on)
          .flatMap((choice) => choice.teams.map(({ id }) => id)),
      ),
    ];
    for (const [page, { key, at }] of this.#named)
      if (!choices[key]?.on || sinceOrUntil(at) >= NAMED_MS) this.#named.delete(page);
    // Each is asked for once, those of the page that asked last first, because Linear gives only so many.
    const named = [
      ...new Set([...this.#named.values()].reverse().flatMap(({ numbers }) => numbers)),
    ];
    this.#isReading = true;
    this.#askedAt = Date.now();
    try {
      const answer = await run(this.#askTickets(teams, named.slice(0, MAX_TICKETS)));
      this.#last = { at: Date.now(), teams: new Set(teams), named: new Set(named), ...answer };
      this.#note('ticketsRead');
      this.#failures = 0;
    } catch (err) {
      this.#fail(err);
      this.#failures += 1;
    }
    this.#isReading = false;
    this.#news();
  }

  /** Asks without the named tickets when Linear refuses the query with them, and then leaves them out for a while. */
  #askTickets(teams: string[], linked: string[]) {
    const send = (linked: string[]) =>
      this.#api.ask(TICKETS, { teams, linked, hasLinked: linked.length > 0 }, parseTickets);
    const isRefused =
      this.#refused !== null &&
      sinceOrUntil(this.#refused.at) < RETRY_MS.at(-1)! &&
      this.#refused.numbers.isSubsetOf(new Set(linked));
    if (isRefused || !linked.length) return send([]);
    return Effect.catchIf(
      send(linked),
      ({ isOfQuery }) => isOfQuery === true,
      () => {
        this.#refused = { at: Date.now(), numbers: new Set(linked) };
        return send([]);
      },
    );
  }

  #note(news: GoodNews): void {
    this.#problem = afterNews(this.#problem, news, Date.now());
  }

  #fail(err: unknown): void {
    this.#problem = afterFailure(err, this.#failures, Date.now());
  }

  #noteKey(isThere: boolean, news: GoodNews): void {
    if (isThere) this.#note(news);
    else this.#problem = { kind: 'unreadable' };
  }

  async #hasKey(): Promise<boolean> {
    if (this.#problem?.kind === 'refused') return false;
    const isThere = await run(this.#api.hasKey());
    this.#noteKey(isThere, 'keyFound');
    return isThere;
  }
}
