import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, assert, describe, it, vi } from '@effect/vitest';
import { Effect, Exit, Fiber } from 'effect';
import { TestClock } from 'effect/testing';
import { Processes, processStart } from './processes.mts';
import type { Signal } from './stopping.mts';
import { afterEvent, type StopEvent, type Stopping } from './stopping.mts';
import * as waiting from './waiting.mts';

const states: Stopping[] = ['running', 'asked', 'killed', 'gone', 'unverified', 'outlived'];
const events: StopEvent[] = ['foundAlive', 'foundGone', 'startUnknown', 'timeRanOut'];

it('the stop of a wait decides each pair of state and event', () => {
  const grid = states.map(
    (state) => `${state}: ${events.map((event) => afterEvent(state, event)).join(' ')}`,
  );
  assert.deepStrictEqual(grid, [
    'running: asked gone unverified running',
    'asked: asked gone unverified killed',
    'killed: killed gone killed outlived',
    'gone: gone gone gone gone',
    'unverified: unverified unverified unverified unverified',
    'outlived: outlived outlived outlived outlived',
  ]);
});

const startedAt = '2026-01-02T03:04:05.000Z';
const startedMs = Date.parse(startedAt);

type Fake = {
  diesOf?: Signal;
  /** What `ps` says at each look. The last one stays. */
  starts?: (number | null)[];
  /** The process ends once it was looked at this often. */
  looks?: number;
};

/** Processes in memory, by their pid. */
function machine(fakes: Record<number, Fake>) {
  const living = new Map(
    Object.entries(fakes).map(([pid, fake]) => [Number(pid), { looks: Infinity, ...fake }]),
  );
  const sent: string[] = [];
  const service = Processes.of({
    isAlive: (pid) => Effect.sync(() => living.has(pid)),
    startOf: (pid) =>
      Effect.sync(() => {
        const fake = living.get(pid)!;
        if (--fake.looks <= 0) living.delete(pid);
        const { starts = [startedMs] } = fake;
        return starts.length > 1 ? starts.shift()! : starts[0];
      }),
    send: (pid, signal) =>
      Effect.sync(() => {
        sent.push(`${signal} ${pid}`);
        if (living.get(pid)?.diesOf === signal) living.delete(pid);
      }),
  });
  return { sent, on: Effect.provideService(Processes, service) };
}

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true });
});

/** A desk on which these processes have a record. */
function desk(...pids: number[]) {
  const root = mkdtempSync(join(tmpdir(), 'waiting-'));
  roots.push(root);
  process.env.AGENT_PAGES_HOME = join(root, 'home');
  const dir = join(root, 'desk');
  mkdirSync(dir);
  const folder = waiting.folderOf(dir);
  mkdirSync(folder, { recursive: true });
  for (const pid of pids) writeFileSync(join(folder, `${pid}.json`), JSON.stringify({ startedAt }));
  return { dir, folder, lock: join(folder, 'waiter.lock') };
}

const replacing = { replace: true, target: 'desk' } as const;
const refusing = { replace: false, target: 'desk' } as const;

describe('replacing a wait', () => {
  it.effect('asks first, kills only after the grace, and then has the desk', () =>
    Effect.gen(function* () {
      const { dir, folder } = desk(7, 8);
      const { on, sent } = machine({ 7: { diesOf: 'SIGTERM' }, 8: { diesOf: 'SIGKILL' } });
      let recorded = 0;
      const fiber = yield* waiting
        .acquire(
          dir,
          replacing,
          Effect.sync(() => {
            recorded++;
          }),
        )
        .pipe(on, Effect.forkChild);
      yield* TestClock.adjust(1_975);
      assert.deepStrictEqual([sent, recorded], [['SIGTERM 7', 'SIGTERM 8'], 0]);
      yield* TestClock.adjust(25);
      assert.deepStrictEqual(sent, ['SIGTERM 7', 'SIGTERM 8', 'SIGKILL 8']);
      yield* TestClock.adjust(25);
      yield* Fiber.join(fiber);
      assert.deepStrictEqual([recorded, readdirSync(folder)], [1, []]);
    }),
  );

  it.effect(
    'goes on after half a second when even SIGKILL does not end one, and keeps its record',
    () =>
      Effect.gen(function* () {
        const { dir, folder } = desk(8);
        const { on } = machine({ 8: {} });
        let recorded = 0;
        const fiber = yield* waiting
          .acquire(
            dir,
            replacing,
            Effect.sync(() => {
              recorded++;
            }),
          )
          .pipe(on, Effect.forkChild);
        yield* TestClock.adjust(2_475);
        assert.strictEqual(recorded, 0);
        yield* TestClock.adjust(25);
        yield* Fiber.join(fiber);
        assert.deepStrictEqual([recorded, readdirSync(folder)], [1, ['8.json']]);
      }),
  );

  it.effect('signals nobody from the first wait on whose start time is unknown', () =>
    Effect.gen(function* () {
      const { dir, folder } = desk(7, 8, 9);
      const { on, sent } = machine({ 7: {}, 8: { starts: [null] }, 9: {} });
      const unknown = yield* waiting.acquire(dir, replacing, Effect.void).pipe(on, Effect.flip);
      assert.strictEqual(
        unknown.message,
        'cannot verify start time of pid 8; stop pid 8 manually and retry',
      );
      assert.deepStrictEqual(sent, ['SIGTERM 7']);
      assert.deepStrictEqual(readdirSync(folder), ['7.json', '8.json', '9.json']);
    }),
  );

  it.effect('takes a wait that ends in the middle of a look for gone', () =>
    Effect.gen(function* () {
      const { dir, folder } = desk(7);
      const { on, sent } = machine({ 7: { starts: [startedMs, startedMs, null], looks: 3 } });
      const fiber = yield* waiting.acquire(dir, replacing, Effect.void).pipe(on, Effect.forkChild);
      yield* TestClock.adjust(25);
      yield* Fiber.join(fiber);
      assert.deepStrictEqual([sent, readdirSync(folder)], [['SIGTERM 7'], []]);
    }),
  );

  it.effect('leaves no lock when it is interrupted in the grace', () =>
    Effect.gen(function* () {
      const { dir, folder, lock } = desk(8);
      const fiber = yield* waiting
        .acquire(dir, replacing, Effect.void)
        .pipe(machine({ 8: {} }).on, Effect.forkChild);
      yield* TestClock.adjust(100);
      assert.isTrue(existsSync(lock));
      yield* Fiber.interrupt(fiber);
      assert.deepStrictEqual(readdirSync(folder), ['8.json']);
    }),
  );
});

describe('the waits on a desk', () => {
  it.effect('refuse another one by name', () =>
    Effect.gen(function* () {
      const { dir, folder } = desk();
      writeFileSync(join(folder, '7.json'), JSON.stringify({ startedAt, agentPane: { id: 't3' } }));
      const { on, sent } = machine({ 7: {} });
      const refused = yield* waiting.acquire(dir, refusing, Effect.void).pipe(on, Effect.flip);
      assert.strictEqual(
        refused.message,
        'a wait already runs on this desk: pid 7 (t3); leave this desk to that session, or pass --replace if it is gone or is your own',
      );
      assert.deepStrictEqual([sent, readdirSync(folder)], [[], ['7.json']]);
    }),
  );

  it.effect('are those whose process is as old as the record, and the other records go', () =>
    Effect.gen(function* () {
      const { dir, folder } = desk(5, 6, 7, 8, 10);
      writeFileSync(join(folder, '9.json'), '{"startedAt": "not a date"}');
      writeFileSync(join(folder, '8.json'), '{"startedAt": ');
      const { on } = machine({
        6: { starts: [startedMs + 2_001] },
        7: { starts: [startedMs + 2_000] },
        8: {},
        9: {},
        10: { starts: [null] },
      });
      const live = yield* waiting.liveOn(dir).pipe(on);
      assert.deepStrictEqual(live, [
        { pid: 7, startedAt },
        { pid: 10, startedAt },
      ]);
      assert.deepStrictEqual(readdirSync(folder).sort(), ['10.json', '7.json']);
    }),
  );
});

describe('the lock', () => {
  const acquire = (dir: string, fakes: Record<number, Fake> = {}) =>
    waiting.acquire(dir, refusing, Effect.void).pipe(machine(fakes).on, Effect.forkChild);

  it.effect('of a live process is waited for, and refused after five seconds', () =>
    Effect.gen(function* () {
      const { dir, lock } = desk();
      writeFileSync(lock, '7\n');
      const fiber = yield* acquire(dir, { 7: {} });
      yield* TestClock.adjust(4_975);
      assert.isUndefined(fiber.pollUnsafe());
      yield* TestClock.adjust(25);
      const busy = yield* Effect.flip(Fiber.join(fiber));
      assert.strictEqual(busy.message, `timed out waiting for waiter lock ${lock}`);
      assert.strictEqual(readFileSync(lock, 'utf8'), '7\n');
    }),
  );

  it.effect('of a dead process is taken away, also after another one died while it did that', () =>
    Effect.gen(function* () {
      const { dir, folder, lock } = desk();
      writeFileSync(lock, '7\n');
      writeFileSync(`${lock}.reap`, '8\n');
      writeFileSync(`${lock}.8.1.tmp`, '8\n');
      yield* Fiber.join(yield* acquire(dir));
      assert.deepStrictEqual(readdirSync(folder), []);
    }),
  );

  it.effect('of a dead process whose pid another one has since is taken away', () =>
    Effect.gen(function* () {
      const { dir, folder, lock } = desk();
      for (const path of [lock, `${lock}.reap`]) {
        writeFileSync(path, '7\n');
        utimesSync(path, startedMs / 1000 - 3, startedMs / 1000 - 3);
      }
      yield* Fiber.join(yield* acquire(dir, { 7: {} }));
      assert.deepStrictEqual(readdirSync(folder), []);
    }),
  );

  it.effect(
    'is held while nobody can tell when its process started, or whether that came first',
    () =>
      Effect.gen(function* () {
        for (const [start, age] of [
          [null, 60],
          [startedMs, 1],
        ]) {
          const { dir, lock } = desk();
          writeFileSync(lock, '7\n');
          utimesSync(lock, startedMs / 1000 - age!, startedMs / 1000 - age!);
          const fiber = yield* acquire(dir, { 7: { starts: [start] } });
          yield* TestClock.adjust(5_000);
          assert.strictEqual((yield* Effect.flip(Fiber.join(fiber)))._tag, 'LockBusy');
        }
      }),
  );

  it.effect('has the start of its holder looked up once, because each look runs `ps`', () =>
    Effect.gen(function* () {
      const { dir, lock } = desk();
      writeFileSync(lock, '7\n');
      const fiber = yield* acquire(dir, { 7: { looks: 2 } });
      yield* TestClock.adjust(5_000);
      assert.strictEqual((yield* Effect.flip(Fiber.join(fiber)))._tag, 'LockBusy');
    }),
  );

  it.effect(
    'without a pid counts for two seconds, because an older command writes that later',
    () =>
      Effect.gen(function* () {
        const { dir, folder, lock } = desk();
        writeFileSync(lock, '');
        utimesSync(lock, 0, 0);
        const fiber = yield* acquire(dir);
        yield* TestClock.adjust(2_000);
        assert.isUndefined(fiber.pollUnsafe());
        yield* TestClock.adjust(25);
        yield* Fiber.join(fiber);
        assert.deepStrictEqual(readdirSync(folder), []);
      }),
  );
});

describe('a lock that nobody can take', () => {
  const cases: Record<string, (lock: string) => void> = {
    'cannot be read': (lock) => {
      writeFileSync(lock, '9\n');
      chmodSync(lock, 0);
    },
    'is a folder': (lock) => mkdirSync(lock),
    'is of a dead process, with a reaper that seems to live': (lock) => {
      writeFileSync(lock, '9\n');
      writeFileSync(`${lock}.reap`, '7\n');
    },
  };
  for (const [name, make] of Object.entries(cases)) {
    it.effect(`because it ${name}, is refused after five seconds`, () =>
      Effect.gen(function* () {
        const { dir, lock } = desk();
        make(lock);
        const fiber = yield* waiting
          .acquire(dir, refusing, Effect.void)
          .pipe(machine({ 7: {} }).on, Effect.forkChild);
        yield* TestClock.adjust(5_000);
        const busy = yield* Effect.flip(Fiber.join(fiber));
        assert.strictEqual(busy.message, `timed out waiting for waiter lock ${lock}`);
      }),
    );
  }
});

it.effect('a command leaves a lock that is not its own, whatever that says', () =>
  Effect.gen(function* () {
    for (const text of ['8\n', `${process.pid}\n`]) {
      const { dir, folder, lock } = desk();
      const swap = Effect.sync(() => {
        writeFileSync(`${lock}.other`, text);
        renameSync(`${lock}.other`, lock);
      });
      yield* waiting.acquire(dir, refusing, swap).pipe(machine({}).on);
      assert.deepStrictEqual(readdirSync(folder), ['waiter.lock']);
    }
  }),
);

it('of several commands at once, one gets each desk', async () => {
  const { dir } = desk();
  const desks = Array.from({ length: 12 }, (_, i) => join(dir, String(i)));
  for (const each of desks) mkdirSync(each);
  const program = `
    import * as Effect from 'effect/Effect';
    import { ofThisMachine, Processes } from ${JSON.stringify(join(import.meta.dirname, 'processes.mts'))};
    import { acquire, folderOf, remember } from ${JSON.stringify(join(import.meta.dirname, 'waiting.mts'))};
    console.log('ready');
    const start = Number(await new Promise((go) => process.stdin.once('data', go)));
    for (const [i, dir] of ${JSON.stringify(desks)}.entries()) {
      while (Date.now() < start + i * 200);
      const own = remember(folderOf(dir), { startedAt: new Date().toISOString() });
      await Effect.runPromise(acquire(dir, { replace: false, target: 'desk' }, own).pipe(
        Effect.provideService(Processes, ofThisMachine),
      )).then(() => console.log(i), (err) => err._tag === 'WaitRuns' || console.log(String(err)));
    }
    console.log('done');
  `;
  const commands = Array.from({ length: 4 }, () => {
    const child = spawn(process.execPath, ['--input-type=module-typescript', '--eval', program], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const command = { child, said: '' };
    child.stdout.on('data', (data) => {
      command.said += data;
    });
    return command;
  });
  const haveSaid = async (word: string) => {
    for (const command of commands) {
      while (!command.said.includes(word)) await once(command.child.stdout, 'data');
    }
  };
  try {
    await haveSaid('ready');
    for (const { child } of commands) child.stdin.write(String(Date.now() + 100));
    await haveSaid('done');
  } finally {
    for (const { child } of commands) child.kill();
  }
  const winners = commands.flatMap(({ said }) => said.match(/^(?!ready|done).+$/gm) ?? []);
  assert.deepStrictEqual(
    winners.sort((a, b) => Number(a) - Number(b)),
    desks.map((_, i) => String(i)),
  );
});

it.effect('a whole wait has a record while it runs and none once it is interrupted', () =>
  Effect.gen(function* () {
    const { dir, folder } = desk();
    const fiber = yield* waiting
      .whileWaiting(dir, refusing, { startedAt }, Effect.never)
      .pipe(machine({}).on, Effect.forkChild);
    yield* TestClock.adjust(0);
    assert.deepStrictEqual(readdirSync(folder), [`${process.pid}.json`]);
    assert.deepStrictEqual(JSON.parse(readFileSync(join(folder, `${process.pid}.json`), 'utf8')), {
      startedAt,
    });
    yield* Fiber.interrupt(fiber);
    assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(fiber)));
    assert.deepStrictEqual(readdirSync(folder), []);
  }),
);

it('the start of a process is the same after the Mac moved to another time zone', async () => {
  const bin = mkdtempSync(join(tmpdir(), 'zone-'));
  // Node keeps the zone that it started in, while each `ps` takes the one of now.
  writeFileSync(join(bin, 'ps'), '#!/bin/sh\nTZ="${TZ:-Pacific/Kiritimati}" exec /bin/ps "$@"\n', {
    mode: 0o755,
  });
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
  vi.stubEnv('TZ', undefined);
  const before = Date.now();
  const child = spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
  try {
    await once(child, 'spawn');
    const start = processStart(child.pid!)!;
    assert.isAtLeast(start, before - 2_000);
    assert.isAtMost(start, Date.now() + 2_000);
  } finally {
    child.kill('SIGKILL');
    vi.unstubAllEnvs();
    rmSync(bin, { recursive: true });
  }
});
