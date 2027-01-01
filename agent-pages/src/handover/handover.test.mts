import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { assert, describe, it, onTestFinished, vi } from '@effect/vitest';
import { setUp } from '../../../tests/ea-harness.mts';
import { claude, reply } from '../../../tests/page-harness.mts';
import {
  Caller,
  claimInPlace,
  claimOutcome,
  type Handover,
  handoverOf,
  type Holder,
  isMarked,
  outcomesOf,
  placeOf,
  setMark,
  settle,
  takeDesk,
  updateHandover,
  writeHandover,
} from '../../ea/handover.mts';
import { recordPane } from '../../ea/launch.mts';
import { recordEa } from '../../ea/memory.mts';

const HOUR = 60 * 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** A process that stands in for an agent in a terminal. */
function agentIn(terminal: string) {
  const child = spawn('/bin/sleep', ['600'], { stdio: 'ignore' });
  onTestFinished(() => void child.kill('SIGKILL'));
  return {
    pid: child.pid!,
    terminal,
    async end() {
      child.kill('SIGKILL');
      if (child.signalCode === null) await once(child, 'exit');
    },
  };
}

type Agent = ReturnType<typeof agentIn>;
const holder = ({ pid, terminal }: Agent, at = ago(0)): Holder => ({ pid, at, terminal });

type Stage = 'none' | 'asked' | 'offered' | 'taken' | 'called off';
const stages: Stage[] = ['none', 'asked', 'offered', 'taken', 'called off'];

/** A desk in one stage of handover 1, from the EA in `t1` to the one that the page started in `t100`. */
function deskIn(stage: Stage, { since = HOUR / 60 } = {}) {
  const set = setUp({ after: onTestFinished } as unknown as TestContext);
  const { dir, id, home, terminals, pane } = set;
  const old = agentIn('t1');
  const fresh = agentIn('t100');
  const program = { status: { state: 'idle' }, program: 'claude' };
  terminals.set('t1', { address: 't1', ...program, labels: {} });
  terminals.set('t100', {
    address: 't100',
    ...program,
    labels: { 'ea.desk': id, 'ea.by': 'page', 'ea.handover': '1' },
  });
  const session = claude(home);
  for (const { pid, terminal } of [old, fresh]) {
    session.is(terminal, pid);
    session.log(terminal, reply(300_000));
  }
  const waits = ({ pid, terminal }: Agent) => {
    recordPane(dir, pane(terminal));
    const env = { AI_AGENT: 'claude-code', CLAUDE_PID: String(pid), HC_TERMINAL_ID: terminal };
    recordEa(dir, env);
  };
  waits(stage === 'taken' ? fresh : old);
  const put = (name: string, value: unknown) =>
    writeFileSync(join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  const isOffered = stage === 'offered' || stage === 'taken';
  const hand: Handover = {
    h: 1,
    from: holder(old),
    own: false,
    tokens: 300_000,
    askedAt: ago(since),
    ...(isOffered && {
      note: '/notes/handoff.md',
      offeredAt: ago(since),
      launchedAt: ago(since),
      to: 't100',
    }),
  };
  if (stage !== 'none') put('handover.json', hand);
  if (stage === 'taken' || stage === 'called off') {
    put('handover.1.outcome', {
      h: 1,
      at: ago(2 * HOUR),
      from: hand.from,
      own: false,
      offered: isOffered,
      outcome: stage,
      ...(stage === 'taken' ? { to: holder(fresh) } : { why: 'the EA ended before it' }),
    });
  }
  return { ...set, old, fresh, hand, waits, put, start: `${id}-1:${fresh.pid}` };
}

function stageOf(dir: string): string {
  const now = handoverOf(dir);
  if (!now) return 'none';
  const { hand, end } = now;
  return `${end?.outcome ?? (hand.offeredAt ? 'offered' : 'asked')} ${hand.h}`;
}

describe('a handover', () => {
  type Desk = ReturnType<typeof deskIn>;
  const events: Record<string, (desk: Desk) => unknown> = {
    'a full memory': ({ make }) => make().tendHandovers(),
    'an offer': ({ make, id, old, notebook }) => {
      const note = join(notebook, 'handoff.md');
      writeFileSync(note, 'All that the next EA needs.');
      const offered = make({ settleMs: 0 }).offer(id, { pid: old.pid, terminal: 't1', note });
      return offered.catch(() => {});
    },
    'the wait of the fresh EA': ({ dir, fresh, start }) =>
      takeDesk(dir, new Caller(fresh.pid, start), 't100'),
    'the end of both EAs': async ({ make, old, fresh, terminals }) => {
      await Promise.all([old.end(), fresh.end()]);
      terminals.clear();
      await make().tendHandovers();
    },
  };

  it('moves in each stage and on each event as listed', async () => {
    const grid = [];
    for (const stage of stages) {
      const row = [];
      for (const happen of Object.values(events)) {
        const desk = deskIn(stage);
        await happen(desk);
        row.push(stageOf(desk.dir));
      }
      grid.push(`${stage}: ${row.join(', ')}`);
    }
    assert.deepStrictEqual(grid, [
      'none: asked 1, none, none, none',
      'asked: asked 1, offered 1, asked 1, called off 1',
      'offered: offered 1, offered 1, taken 1, called off 1',
      'taken: asked 2, taken 1, taken 1, taken 1',
      'called off: asked 2, called off 1, called off 1, called off 1',
    ]);
  });

  it('that is offered is over after three hours, whoever lives and also while Herdr is silent', async () => {
    const olds: Record<string, (desk: Desk) => unknown> = {
      'the old EA waits': ({ waitIn }) => waitIn('t1'),
      'the old EA does not wait': () => {},
      'the old EA is gone': ({ old }) => old.end(),
    };
    const freshes: Record<string, (desk: Desk) => unknown> = {
      'the fresh one lives': () => {},
      'the fresh one is gone': ({ terminals }) => terminals.delete('t100'),
      'Herdr is silent': ({ herdr }) => {
        herdr.instead = () => ({ code: null, stdout: '', stderr: '' });
      },
    };
    const grid = [];
    for (const [what, prepareOld] of Object.entries(olds)) {
      for (const [other, prepareFresh] of Object.entries(freshes)) {
        const desk = deskIn('offered', { since: 3 * HOUR });
        await prepareOld(desk);
        await prepareFresh(desk);
        await desk.make().tendHandovers();
        grid.push(`${what}, ${other}: ${stageOf(desk.dir)}`);
      }
    }
    assert.deepStrictEqual(grid, [
      'the old EA waits, the fresh one lives: called off 1',
      'the old EA waits, the fresh one is gone: called off 1',
      'the old EA waits, Herdr is silent: called off 1',
      'the old EA does not wait, the fresh one lives: called off 1',
      'the old EA does not wait, the fresh one is gone: called off 1',
      'the old EA does not wait, Herdr is silent: called off 1',
      'the old EA is gone, the fresh one lives: called off 1',
      'the old EA is gone, the fresh one is gone: called off 1',
      'the old EA is gone, Herdr is silent: called off 1',
    ]);
  });

  it('that is offered goes on as listed, whoever lives and however far the start of the fresh EA is', async () => {
    const olds: Record<string, (desk: Desk) => unknown> = {
      'old waits': ({ waitIn }) => waitIn('t1'),
      'old does not wait': () => {},
      'old is gone': ({ old, terminals }) => {
        terminals.delete('t1');
        return old.end();
      },
    };
    const launches: Record<string, (at: string) => Partial<Handover>> = {
      'not started': () => ({ launchedAt: undefined, to: undefined }),
      'started, terminal unknown': (launchedAt) => ({ launchedAt, to: undefined }),
      'started in t100': (launchedAt) => ({ launchedAt, to: 't100' }),
    };
    const freshes: Record<string, (desk: Desk) => unknown> = {
      lives: () => {},
      gone: ({ terminals }) => terminals.delete('t100'),
      silent: ({ herdr }) => {
        herdr.instead = () => ({ code: null, stdout: '', stderr: '' });
      },
    };
    const grid = [];
    for (const [who, prepareOld] of Object.entries(olds)) {
      for (const [how, launch] of Object.entries(launches)) {
        for (const minutes of [1, 11]) {
          const row = [];
          for (const prepareFresh of Object.values(freshes)) {
            const desk = deskIn('offered', { since: minutes * 60_000 });
            updateHandover(desk.dir, 1, launch(desk.hand.launchedAt!));
            await prepareOld(desk);
            await prepareFresh(desk);
            await desk.make().tendHandovers();
            const runs = desk.herdr.runs().length;
            const why = handoverOf(desk.dir)!.end?.why;
            row.push((why ?? 'offered') + (runs ? ', starts one' : ''));
          }
          grid.push(`${who}, ${how}, ${minutes} min: ${row.join(' | ')}`);
        }
      }
    }
    const slow = 'the fresh EA was not ready within 10 minutes';
    const closed = 'the fresh EA closed before it was ready';
    const stopped = 'your EA stopped before it was done';
    const lost = 'both EAs closed before it was done, starts one';
    // The fresh EA lives | is gone | Herdr is silent.
    assert.deepStrictEqual(grid, [
      'old waits, not started, 1 min: offered | offered, starts one | offered',
      'old waits, not started, 11 min: offered | offered, starts one | offered',
      'old waits, started, terminal unknown, 1 min: offered | offered, starts one | offered',
      `old waits, started, terminal unknown, 11 min: ${slow} | ${slow} | ${slow}`,
      `old waits, started in t100, 1 min: offered | ${closed} | offered`,
      `old waits, started in t100, 11 min: ${slow} | ${slow} | ${slow}`,
      'old does not wait, not started, 1 min: offered | offered | offered',
      `old does not wait, not started, 11 min: offered | ${stopped} | offered`,
      'old does not wait, started, terminal unknown, 1 min: offered | offered | offered',
      `old does not wait, started, terminal unknown, 11 min: offered | ${stopped} | offered`,
      'old does not wait, started in t100, 1 min: offered | offered | offered',
      `old does not wait, started in t100, 11 min: offered | ${stopped} | offered`,
      `old is gone, not started, 1 min: offered | ${lost} | offered`,
      `old is gone, not started, 11 min: offered | ${lost} | offered`,
      `old is gone, started, terminal unknown, 1 min: offered | ${lost} | offered`,
      `old is gone, started, terminal unknown, 11 min: offered | ${lost} | offered`,
      `old is gone, started in t100, 1 min: offered | ${lost} | offered`,
      `old is gone, started in t100, 11 min: offered | ${lost} | offered`,
    ]);
  });

  it('gives each agent its place', async () => {
    const other = agentIn('t7');
    const desks: Record<string, () => Desk | Promise<Desk>> = {
      none: () => deskIn('none'),
      asked: () => deskIn('asked'),
      'asked, and another session waited since': () => {
        const desk = deskIn('asked');
        desk.waits(other);
        return desk;
      },
      offered: () => deskIn('offered'),
      'taken, and the old EA waited last': () => {
        const desk = deskIn('taken');
        desk.waits(desk.old);
        return desk;
      },
      'taken by one that died before it waited': async () => {
        const desk = deskIn('taken');
        desk.waits(desk.old);
        await desk.fresh.end();
        return desk;
      },
      taken: () => deskIn('taken'),
      'called off': () => deskIn('called off'),
      'asked again after it was taken': () => {
        const desk = deskIn('taken');
        desk.put('handover.json', { ...desk.hand, h: 2, from: holder(desk.fresh), offeredAt: '' });
        return desk;
      },
      damaged: () => {
        const desk = deskIn('offered');
        desk.put('handover.1.outcome', '{"h":1,"outcome":"tak');
        return desk;
      },
    };
    const grid = [];
    for (const [what, make] of Object.entries(desks)) {
      const { dir, id, old, fresh, start } = await make();
      const callers = [
        new Caller(old.pid),
        new Caller(fresh.pid, start),
        new Caller(other.pid, start),
        new Caller(other.pid, `${id}-1:${other.pid}`),
        new Caller(other.pid),
        new Caller(undefined),
      ];
      grid.push(`${what}: ${callers.map((caller) => placeOf(dir, caller)).join(' ')}`);
    }
    // The old EA, the fresh one, an agent that the fresh one started, a second start for the same handover, another
    // session, one without a process.
    assert.deepStrictEqual(grid, [
      'none: free free free free free free',
      'asked: asked free free free free free',
      'asked, and another session waited since: replaced free free free free free',
      'offered: watching taking closed taking closed closed',
      'taken, and the old EA waited last: out free closed stopped closed closed',
      'taken by one that died before it waited: out stopped free stopped free free',
      'taken: out free free stopped free free',
      'called off: free stopped stopped stopped free free',
      'asked again after it was taken: out asked free stopped free free',
      'damaged: damaged damaged damaged damaged damaged damaged',
    ]);
  });

  it('that is offered while another session looks keeps that session from the submissions', () => {
    const { dir } = deskIn('asked');
    const other = new Caller(agentIn('t7').pid);
    const is = other.is.bind(other);
    other.is = (holder) => {
      updateHandover(dir, 1, { offeredAt: ago(0) });
      return is(holder);
    };
    assert.throws(
      () => claimInPlace(dir, other, () => ({ submission: 1 })),
      'this desk is being handed to a fresh EA, so nobody else may act on it now',
    );
  });

  it('that is called off is news only for an EA that was told of the request', () => {
    const { dir, old } = deskIn('called off');
    const caller = new Caller(old.pid);
    assert.isNull(claimOutcome(dir, caller));
    setMark(dir, 1, 'told');
    assert.deepStrictEqual(claimOutcome(dir, caller)?.handover, {
      outcome: 'called off',
      why: 'the EA ended before it',
    });
    assert.isNull(claimOutcome(dir, caller));
  });
});

describe('the files of a handover', () => {
  const from = { pid: 7, at: '2026-01-02T03:04:05.000Z', terminal: 't1' };
  const hand = { h: 1, from, own: true, tokens: 250_000, askedAt: '2026-01-02T03:04:06.000Z' };
  const folder = () => setUp({ after: onTestFinished } as unknown as TestContext).dir;
  const filesIn = (dir: string) =>
    Object.fromEntries(
      readdirSync(dir)
        .filter((name) => name.startsWith('handover'))
        .map((name) => [name, readFileSync(join(dir, name), 'utf8')]),
    );

  it('have the names and the text that other versions read', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-01-02T04:00:00.000Z') });
    onTestFinished(() => void vi.useRealTimers());
    const dir = folder();
    writeHandover(dir, hand);
    updateHandover(dir, 2, { to: 't8' });
    updateHandover(dir, 1, { note: '/n.md', offeredAt: '2026-01-02T03:04:07.000Z' });
    settle(dir, handoverOf(dir)!.hand, { outcome: 'taken', to: { ...from, pid: 8 } });
    settle(dir, { ...hand, h: 2 }, { outcome: 'called off', why: 'both closed', lost: true });
    assert.deepStrictEqual([setMark(dir, 1, 'told'), setMark(dir, 1, 'told')], [true, false]);
    assert.deepStrictEqual([isMarked(dir, 1, 'told'), isMarked(dir, 1, 'heard')], [true, false]);
    const start = '"from":{"pid":7,"at":"2026-01-02T03:04:05.000Z","terminal":"t1"},"own":true';
    assert.deepStrictEqual(filesIn(dir), {
      'handover.json': `{"h":1,${start},"tokens":250000,"askedAt":"2026-01-02T03:04:06.000Z","note":"/n.md","offeredAt":"2026-01-02T03:04:07.000Z"}`,
      'handover.1.outcome': `{"h":1,"at":"2026-01-02T04:00:00.000Z",${start},"offered":true,"outcome":"taken","to":{"pid":8,"at":"2026-01-02T03:04:05.000Z","terminal":"t1"}}`,
      'handover.2.outcome': `{"h":2,"at":"2026-01-02T04:00:00.000Z",${start},"offered":false,"outcome":"called off","why":"both closed","lost":true}`,
      'handover.1.told': '',
    });
  });

  it('give the first outcome to whoever comes second', () => {
    const dir = folder();
    writeHandover(dir, hand);
    settle(dir, hand, { outcome: 'called off', why: 'the EA ended before it' });
    const late = settle(dir, hand, { outcome: 'taken', to: from });
    assert.deepStrictEqual([late.outcome, late.why], ['called off', 'the EA ended before it']);
  });

  it('count without the drafts of a writer that was killed', () => {
    const dir = folder();
    writeHandover(dir, hand);
    const drafts = ['json.9.tmp', 'json.9.1.tmp', '1.outcome.9.tmp', '1.outcome.9.1.tmp'];
    for (const name of drafts) writeFileSync(join(dir, `handover.${name}`), '{"h":');
    assert.deepStrictEqual([handoverOf(dir), outcomesOf(dir)], [{ hand, end: undefined }, []]);
    assert.strictEqual(settle(dir, hand, { outcome: 'taken', to: from }).outcome, 'taken');
  });
});
