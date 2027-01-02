import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from '@effect/vitest';
import { appendEntry } from '../../ea/conversation.ts';
import { Caller, settle, writeHandover } from '../../ea/handover.ts';
import { recordPane, type EaState } from '../../ea/launch.ts';
import { recordEa } from '../../ea/memory.ts';
import { watchedDesks } from '../../ea/server.ts';
import type { Notice } from '../../server.ts';
import { dirId, writeJson } from '../../store.ts';
import { tenantKey } from '../../tenant.ts';
import { choose } from '../pulls/pulls.ts';
import { type Log, readLogs } from './logs.ts';
import { claimQuiet, quietLines } from './news.ts';
import { stallsOf } from './stalls.ts';
import { Watch } from './watch.ts';

const MINUTE = 60_000;
const TENANT = '/projects/shop';
const SECRET = 'plum pudding';
/** Noon tomorrow, so that no test goes over midnight and every process here is older. */
const start = new Date().setHours(36, 0, 0, 0);

const calls = (name: string, id = 'c1') => ({
  type: 'assistant',
  message: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input: SECRET }] },
});
const result = (id = 'c1') => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: SECRET }] },
});
const says = (text: string) => ({ type: 'user', message: { content: [{ type: 'text', text }] } });
const ends = {
  type: 'assistant',
  message: { stop_reason: 'end_turn', content: [{ type: 'text', text: SECRET }] },
};
const other = { type: 'api-request', note: 'of the "user"' };

let home: string;
let dir: string;
let main: string;

function write(path: string, entries: object[], rest = '') {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, entries.map((e) => `${JSON.stringify(e)}\n`).join('') + rest);
  utimesSync(path, start / 1000, start / 1000);
}
const helperPath = (name: string) => join(main.slice(0, -6), 'subagents', `agent-${name}.jsonl`);

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'quiet-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('AGENT_PAGES_HOME', home);
  dir = join(home, 'desk');
  main = join(home, '.claude', 'projects', '-projects-shop', 'one.jsonl');
  write(main, [ends]);
  writeJson(join(home, '.claude', 'sessions', `${process.pid}.json`), { sessionId: 'one' });
  writeJson(join(home, 'desks.json'), { [dirIdOf(dir)]: { dir, tenant: TENANT } });
  choose(tenantKey(TENANT), true);
  brief({});
  openEa();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

function dirIdOf(path: string) {
  mkdirSync(join(path, 'briefs'), { recursive: true });
  return dirId(path);
}

const task = { id: 'build', text: 'Build it.', state: 'doing', waitsOn: '', needs: [] };
const card = {
  id: 'api',
  name: 'API',
  status: 'on-track',
  tasks: [task],
  sessions: [],
  sources: [],
  actions: [],
  questions: [],
  concerns: [],
  settled: [],
};
function brief(extra: object, n = 1) {
  const path = join(dir, 'briefs', `${n}.json`);
  writeJson(path, {
    title: 'Shop',
    workstreams: [{ ...card, ...extra }],
  });
  utimesSync(path, start / 1000, start / 1000);
}

/** This process stands in for the EA. */
function openEa(pid = process.pid) {
  recordPane(dir, { host: 'herdr', id: 't5', label: 't5', raise: [] });
  const env = {
    AI_AGENT: 'claude-code_2-1-0_agent',
    CLAUDE_PID: String(pid),
    HC_TERMINAL_ID: 't5',
  };
  recordEa(dir, env);
}

describe('the end of a log', () => {
  const big = { ...other, blob: 'x'.repeat(5 * 1024 * 1024) };
  it.each<[string, boolean, object[], string?]>([
    ['a command that runs', true, [calls('Bash'), other]],
    ['an answer that never comes', true, [calls('Bash'), result(), other]],
    ['a result whose call is far up', true, [calls('Bash'), big, result()]],
    ['a finished turn', false, [calls('Bash'), result(), ends, other]],
    ['a report', false, [calls('SubagentHandback'), result(), big]],
    ['a report without its result', false, [calls('SubagentHandback')]],
    ['a structured report', false, [calls('StructuredOutput'), result()]],
    ['a stop by the user', false, [calls('Bash'), result(), says(SECRET)]],
    ['a question to the user', false, [calls('AskUserQuestion')]],
    ['a helper that it waits for', false, [calls('Agent')]],
    ['a line that was cut off', false, [calls('Bash')], '{"type":"assis'],
    ['a damaged line', false, [calls('Bash')], '{"type":"user"\n'],
    ['nothing known', false, [other]],
  ])('%s', async (_, isOpen, entries, rest) => {
    write(helperPath('a1'), entries, rest);
    const logs = await readLogs(main, { startedAt: 0, movedSince: Infinity });
    expect(logs.find(({ helper }) => helper === 'a1')?.isOpen).toBe(isOpen);
    expect(JSON.stringify(logs)).not.toContain(SECRET);
  });

  it('reads an end once for each time, finds helpers in folders below and leaves those of an earlier process', async () => {
    const path = helperPath('a1');
    const deep = join(dirname(path), 'workflows', 'w1', 'agent-a2.jsonl');
    const at = new Date(1_700_000_000_000);
    const look = async (startedAt = 0) =>
      (await readLogs(main, { startedAt, movedSince: Infinity }))
        .filter((l) => l.isOpen)
        .map((l) => l.helper);
    for (const p of [path, deep]) write(p, [calls('Bash')]);
    write(join(dirname(path), 'journal.jsonl'), [calls('Bash')]);
    utimesSync(path, at, at);
    expect(new Set(await look())).toEqual(new Set(['a1', 'a2']));
    expect(await look(at.getTime() + 1)).toEqual(['a2']);
    write(path, [ends]);
    utimesSync(path, at, at);
    expect(await look()).toContain('a1');
    utimesSync(path, at, new Date(at.getTime() + 1000));
    expect(await look()).toEqual(['a2']);
  });

  it('gives nothing for a missing folder but the EA itself', async () => {
    expect(await readLogs(main, { startedAt: 0, movedSince: Infinity })).toMatchObject([
      { helper: null, isOpen: false },
    ]);
  });
});

describe('what is quiet', () => {
  const now = 1_700_000_000_000;
  const ago = (minutes: number) => now - minutes * MINUTE;
  const log = (helper: string | null, minutes: number, isOpen: boolean): Log => ({
    helper,
    at: ago(minutes),
    isOpen,
  });
  const quiet = (more: Partial<Parameters<typeof stallsOf>[0]>) =>
    stallsOf({
      now,
      from: 0,
      wroteAt: ago(60),
      seenAt: 0,
      logs: [log(null, 60, false)],
      tasks: ['api/build'],
      ...more,
    }).due.map(({ who, helper }) => helper ?? who);

  it.each<[string, string[], Parameters<typeof quiet>[0]]>([
    ['a helper after 12 minutes', ['a'], { logs: [log(null, 30, false), log('a', 12, true)] }],
    ['a helper before that', [], { logs: [log(null, 30, false), log('a', 12 - 1 / 60, true)] }],
    [
      'a helper that hangs beside one at work',
      ['a'],
      { logs: [log('a', 20, true), log('b', 1, true)] },
    ],
    ['a helper without a task in work', ['a'], { logs: [log('a', 20, true)], tasks: [] }],
    ['the EA itself', ['ea'], { logs: [log(null, 12, true)] }],
    ['nobody', ['nobody'], { logs: [log(null, 12, false), log('a', 30, false)] }],
    ['an EA that wrote in its log', [], { logs: [log(null, 11, false), log('a', 30, false)] }],
    ['a helper that ended just now', [], { logs: [log(null, 30, false), log('a', 11, false)] }],
    ['an EA that wrote on the desk', [], { wroteAt: ago(11) }],
    ['no task in work', [], { tasks: [] }],
    ['silence from before the watch', [], { from: ago(11), logs: [log('a', 60, true)] }],
    ['no EA', ['no-ea'], { logs: null }],
    ['an EA that closed just now', [], { logs: null, seenAt: ago(11) }],
  ])('%s', (_, expected, facts) => {
    expect(quiet(facts)).toEqual(expected);
  });
});

describe('the watch of a desk', () => {
  const me = new Caller(process.pid);
  let notices: Notice[];
  let sent: unknown[];
  let isTabOpen: boolean;
  let isBlocked: boolean;
  let state: EaState['state'];
  let watch: Watch;

  const begin = () =>
    new Watch({
      tabs: {
        anyOpen: async () => isTabOpen,
        notify: (n) => void notices.push(n),
        send: (_, message) => void sent.push(message),
      },
      launcher: {
        isBlocked: async () => isBlocked,
        look: async () => ({ state, text: '', canStart: false, askAgainIn: 0 }),
      },
    });
  /** Runs the turns of the minutes from `first` to `last`. */
  async function minutes(first: number, last = first) {
    for (let m = first; m <= last; m++) await watch.turn(watchedDesks(), start + m * MINUTE);
  }
  const at = (m: number) =>
    new Date(start + m * MINUTE).toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
  const lines = (m: number) => quietLines(dir, TENANT, start + m * MINUTE);
  /** What a `wait` of the EA prints at a minute. */
  function hear(m: number) {
    vi.useFakeTimers({ toFake: ['Date'], now: start + m * MINUTE });
    try {
      return claimQuiet(dir, TENANT, me);
    } finally {
      vi.useRealTimers();
    }
  }
  /** Writes a progress line at a minute. */
  function answer(m: number, text = 'The tests still run.') {
    appendEntry(dir, { at: '', kind: 'progress', workstream: 'api', text });
    const time = new Date(start + m * MINUTE);
    utimesSync(join(dir, 'conversation.jsonl'), time, time);
  }
  function move(path: string, m: number) {
    const time = new Date(start + m * MINUTE);
    utimesSync(path, time, time);
  }

  beforeEach(() => {
    notices = [];
    sent = [];
    isTabOpen = true;
    isBlocked = false;
    state = 'none';
    watch = begin();
  });

  it('asks the EA after 12 minutes and tells the user 5 minutes later, once', async () => {
    write(helperPath('a1'), [calls('Bash')]);
    await minutes(0, 11);
    expect([hear(11), lines(11), sent]).toEqual([null, [], []]);
    await minutes(12);
    expect(lines(12)).toEqual([`A helper has been silent since ${at(0)}. Your EA has been asked.`]);
    expect(sent).toEqual([{ kind: 'ea' }]);
    expect(hear(12)?.news).toEqual([
      { kind: 'quiet', helper: 'a1', since: expect.any(String), tasks: [] },
    ]);
    expect(hear(12)).toBeNull();
    await minutes(13, 16);
    expect(notices).toEqual([]);
    watch = begin();
    await minutes(17, 18);
    expect(notices, 'a server that started counts the silence from its start').toEqual([]);
    await minutes(19, 40);
    expect(notices).toMatchObject([
      {
        title: 'Shop: work is quiet',
        body: `A helper has been silent since ${at(0)}. Your EA was asked at ${at(12)} and has not answered.`,
        parts: ['api'],
      },
    ]);
    watch = begin();
    await minutes(41, 60);
    expect([notices.length, hear(60)]).toEqual([1, null]);
    expect(readFileSync(join(dir, 'news.json'), 'utf8')).not.toContain(SECRET);
  });

  it('tells the user at minute 17', async () => {
    write(helperPath('a1'), [calls('Bash')]);
    await minutes(0, 16);
    expect(notices).toEqual([]);
    await minutes(17);
    expect(notices).toHaveLength(1);
  });

  it('takes only what the EA writes after it heard as an answer', async () => {
    write(helperPath('a1'), [calls('Bash')]);
    await minutes(0, 12);
    answer(13);
    await minutes(13);
    expect(lines(13)).toHaveLength(1);
    hear(14);
    answer(15);
    expect(lines(15)).toEqual([]);
    await minutes(14, 60);
    expect([notices, hear(60)]).toEqual([[], null]);
    move(helperPath('a1'), 60);
    await minutes(61, 72);
    expect(hear(72)?.news, 'a second hang of it is another stall').toHaveLength(1);
  });

  it('asks once about a long test run that the EA answers for', async () => {
    await minutes(0, 12);
    expect(lines(12)).toEqual([
      `1 task is marked as in work, but nobody seems to have worked on it since ${at(0)}. Your EA has been asked.`,
    ]);
    expect(hear(12)?.news).toMatchObject([{ tasks: ['api/build'] }]);
    move(main, 13);
    answer(13);
    await minutes(13, 60);
    expect([notices, lines(60), hear(60)]).toEqual([[], [], null]);
  });

  it('forgets a stall that the EA did not hear of when work goes on', async () => {
    await minutes(0, 12);
    move(main, 13);
    await minutes(13);
    expect([lines(13), hear(13)]).toEqual([[], null]);
  });

  it('counts anew after a sleep of the Mac', async () => {
    write(helperPath('a1'), [calls('Bash')]);
    await minutes(0, 5);
    await minutes(185, 196);
    expect([lines(196), notices]).toEqual([[], []]);
    await minutes(197);
    expect(lines(197)).toHaveLength(1);
  });

  it('keeps the notification until a tab is open', async () => {
    write(helperPath('a1'), [calls('Bash')]);
    isTabOpen = false;
    await minutes(0, 30);
    expect(notices).toEqual([]);
    isTabOpen = true;
    await minutes(31, 33);
    expect(notices).toHaveLength(1);
  });

  it('is silent while a prompt waits on the user', async () => {
    write(main, [calls('Bash')]);
    isBlocked = true;
    await minutes(0, 30);
    expect([lines(30), notices]).toEqual([[], []]);
  });

  it('tells only the user of an EA that hangs', async () => {
    write(main, [calls('Bash')]);
    await minutes(0, 17);
    expect(hear(17)).toBeNull();
    expect(notices.map((n) => n.body)).toEqual([`Your EA has been silent since ${at(0)}.`]);
  });

  it('tells the user at once when no EA is open, and says nothing while that is not sure', async () => {
    await minutes(0, 5);
    // No process has this number.
    openEa(99_999_999);
    state = 'unknown';
    await minutes(6, 20);
    expect(notices).toEqual([]);
    state = 'none';
    await minutes(21, 28);
    expect(notices, 'it was last seen to be unsure at minute 17').toEqual([]);
    await minutes(29);
    expect(notices).toHaveLength(1);
    await minutes(30, 60);
    expect(hear(60)).toBeNull();
    expect(notices.map((n) => n.body)).toEqual([
      'No EA is open, and 1 task is still marked as in work.',
    ]);
  });

  it('says nothing while another agent than the one of the log works on the desk', async () => {
    write(helperPath('a1'), [calls('Bash')]);
    const pane = { host: 'herdr' as const, id: 't6', label: 't6', raise: [] };
    recordPane(dir, pane);
    move(join(home, 'panes', dirId(dir), 'herdr%3At6.json'), 1);
    await minutes(0, 30);
    expect(lines(30)).toEqual([]);
  });

  it('says nothing while a desk is offered, and still asks an EA that is to offer it', async () => {
    write(helperPath('a1'), [calls('Bash')]);
    const askedAt = new Date(start).toISOString();
    const hand = {
      h: 1,
      from: { pid: process.pid, at: askedAt, terminal: 't5' },
      own: true,
      tokens: 250_000,
      askedAt,
    };
    writeHandover(dir, hand);
    await minutes(0, 12);
    expect(hear(12)?.howToAnswer).toContain('leave its task to the fresh EA');
    writeHandover(dir, { ...hand, offeredAt: askedAt });
    await minutes(13, 40);
    expect([lines(40), notices]).toEqual([[], []]);
    settle(dir, hand, { outcome: 'called off', why: 'nobody came' });
    await minutes(41, 52);
    expect(lines(52)).toEqual([]);
    await minutes(53);
    expect(lines(53)).toHaveLength(1);
  });

  it('forgets what it noticed where the switch goes off or a newer desk comes', async () => {
    write(helperPath('a1'), [calls('Bash')]);
    await minutes(0, 12);
    choose(tenantKey(TENANT), false);
    expect([lines(12), hear(12)]).toEqual([[], null]);
    await minutes(13);
    choose(tenantKey(TENANT), true);
    expect([lines(13), hear(13)]).toEqual([[], null]);
    await minutes(14, 26);
    expect(lines(26)).toHaveLength(1);
    const newer = join(home, 'newer');
    writeJson(join(home, 'desks.json'), {
      [dirId(dir)]: { dir, tenant: TENANT },
      [dirIdOf(newer)]: { dir: newer, tenant: TENANT },
    });
    writeJson(join(newer, 'briefs', '1.json'), { title: 'New', workstreams: [] });
    await minutes(27);
    expect(lines(27)).toEqual([]);
  });

  const item = { id: 'gate', question: 'Merge?', options: [] };
  it.each<[string, string[], object]>([
    ['a task in work', ['api/build'], {}],
    ['a task that waits', [], { tasks: [{ ...task, waitsOn: 'the checks' }] }],
    ['a task that is not begun', [], { tasks: [{ ...task, state: 'todo' }] }],
    ['a finished card', [], { status: 'done' }],
    ['a card that says it waits on him', [], { status: 'waiting-on-you' }],
    ['a card with an open question', [], { questions: [item] }],
    ['an agent in a terminal of its own', [], { sessions: [{ terminal: 't7', label: 'x' }] }],
  ])('watches %s', (_, tasks, extra) => {
    brief(extra, 2);
    expect(watchedDesks().map((d) => d.tasks)).toEqual([tasks]);
  });

  it('keeps the news of checks beside it', async () => {
    const check = { kind: 'checks', url: 'https://github.com/o/r/pull/7' };
    writeJson(join(dir, 'news.json'), [check]);
    await minutes(0, 12);
    const saved: { kind: string }[] = JSON.parse(readFileSync(join(dir, 'news.json'), 'utf8'));
    expect(saved.map((n) => n.kind)).toEqual(['checks', 'quiet']);
  });
});
