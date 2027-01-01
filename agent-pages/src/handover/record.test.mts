import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, assert, beforeEach, describe, it } from '@effect/vitest';
import { vi } from 'vite-plus/test';
import {
  Caller,
  type Handover,
  outcomesOf,
  placeOf,
  setMark,
  settle,
  takenOf,
  writeHandover,
} from '../../ea/handover.mts';

const { disk } = vi.hoisted(() => ({
  disk: { syncsFolders: true, afterRead: (_path: string) => {} },
}));
vi.mock('node:fs', async (load) => {
  const fs = await load<typeof import('node:fs')>();
  const andThen =
    <A,>(read: (path: string, ...rest: unknown[]) => A) =>
    (path: string, ...rest: unknown[]) => {
      try {
        return read(path, ...rest);
      } finally {
        disk.afterRead(path);
      }
    };
  return {
    ...fs,
    readFileSync: andThen(fs.readFileSync as never),
    readdirSync: andThen(fs.readdirSync as never),
    fsyncSync: (fd: number) => {
      if (!disk.syncsFolders && fs.fstatSync(fd).isDirectory()) {
        throw new Error('EINVAL: invalid argument, fsync');
      }
      fs.fsyncSync(fd);
    },
  };
});

const at = '2026-01-02T03:04:05.000Z';
const first = { pid: process.pid, at: new Date().toISOString(), terminal: 't1' };
const second = { pid: 8, at, terminal: 't2' };
const hand: Handover = { h: 1, from: first, own: true, tokens: 250_000, askedAt: at };

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'handover-'));
});
afterEach(() => {
  disk.syncsFolders = true;
  disk.afterRead = () => {};
  rmSync(dir, { recursive: true });
});

describe('the files of a desk', () => {
  it('never show the next handover without the outcome of the one before it', () => {
    writeHandover(dir, { ...hand, offeredAt: at });
    disk.afterRead = (path) => {
      if (!path.startsWith(dir)) return;
      disk.afterRead = () => {};
      settle(dir, hand, { outcome: 'taken', to: second });
      writeHandover(dir, { ...hand, h: 2, from: second });
    };
    assert.strictEqual(placeOf(dir, new Caller(first.pid)), 'out');
  });

  it('give the outcomes by number, so that the tenth comes after the ninth', () => {
    for (const h of [10, 9, 2]) {
      const end = { h, at, from: first, own: true, offered: true, outcome: 'taken', to: second };
      writeFileSync(join(dir, `handover.${h}.outcome`), JSON.stringify(end));
    }
    assert.deepStrictEqual(
      outcomesOf(dir).map(({ h }) => h),
      [2, 9, 10],
    );
    assert.strictEqual(takenOf(dir).at(-1)?.h, 10);
  });

  it('count as written when only the sync of the desk fails', () => {
    disk.syncsFolders = false;
    writeHandover(dir, hand);
    assert.strictEqual(settle(dir, hand, { outcome: 'taken', to: second }).outcome, 'taken');
    assert.deepStrictEqual([setMark(dir, 1, 'told'), setMark(dir, 1, 'told')], [true, false]);
  });
});
