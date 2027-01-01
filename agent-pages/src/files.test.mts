import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, assert, describe, it } from '@effect/vitest';
import { Effect } from 'effect';
import { vi } from 'vite-plus/test';
import { createFile, replaceFile, sweepDrafts } from './files.mts';

// The name of each file that is synced, in order. No test can cut the power.
const { synced, disk } = vi.hoisted(() => ({
  synced: [] as number[],
  disk: { syncs: (_isFolder: boolean): boolean => true },
}));
vi.mock('node:fs', async (load) => {
  const fs = await load<typeof import('node:fs')>();
  return {
    ...fs,
    fsyncSync: (fd: number) => {
      const file = fs.fstatSync(fd);
      if (!disk.syncs(file.isDirectory())) throw new Error('EINVAL: invalid argument, fsync');
      synced.push(file.ino);
      fs.fsyncSync(fd);
    },
  };
});

const folders: string[] = [];

function folder(): string {
  const made = mkdtempSync(join(tmpdir(), 'files-'));
  folders.push(made);
  return made;
}

afterEach(() => {
  disk.syncs = () => true;
  for (const made of folders.splice(0)) rmSync(made, { recursive: true });
});

describe('a whole write', () => {
  it.effect('replaces what is there, with the permissions asked for', () =>
    Effect.gen(function* () {
      const dir = folder();
      const path = join(dir, 'desk.json');
      writeFileSync(path, 'old');
      yield* replaceFile(path, 'new', { mode: 0o600 });
      assert.strictEqual(readFileSync(path, 'utf8'), 'new');
      assert.strictEqual(statSync(path).mode & 0o777, 0o600);
      assert.deepStrictEqual(readdirSync(dir), ['desk.json']);
    }),
  );

  it.effect('creates a file for one only, and keeps what that one wrote', () =>
    Effect.gen(function* () {
      const dir = folder();
      const path = join(dir, '1.delivered');
      const won = yield* Effect.forEach(['first', 'second'], (text) => createFile(path, text));
      assert.deepStrictEqual(won, [true, false]);
      assert.strictEqual(readFileSync(path, 'utf8'), 'first');
      assert.deepStrictEqual(readdirSync(dir), ['1.delivered']);
    }),
  );

  it.effect('syncs the file and then the folder that has its name', () =>
    Effect.gen(function* () {
      const dir = folder();
      for (const [name, write] of Object.entries({ replaceFile, createFile })) {
        const path = join(dir, name);
        synced.length = 0;
        yield* write(path, 'text');
        assert.deepStrictEqual(synced, [statSync(path).ino, statSync(dir).ino], name);
      }
    }),
  );

  it.effect(
    'is done when only the sync of the folder fails, and not when that of the file does',
    () =>
      Effect.gen(function* () {
        for (const [write, answer] of [
          [replaceFile, undefined],
          [createFile, true],
        ] as const) {
          const dir = folder();
          const path = join(dir, 'desk.json');
          disk.syncs = (isFolder) => isFolder;
          const refused = yield* Effect.flip(write(path, 'text'));
          assert.strictEqual(refused.message, 'EINVAL: invalid argument, fsync');
          assert.deepStrictEqual(readdirSync(dir), []);
          disk.syncs = (isFolder) => !isFolder;
          const done: unknown = yield* write(path, 'text');
          assert.strictEqual(done, answer);
          assert.strictEqual(readFileSync(path, 'utf8'), 'text');
          assert.deepStrictEqual(readdirSync(dir), ['desk.json']);
        }
      }),
  );

  it.effect('goes past the draft that a killed process with the same pid left', () =>
    Effect.gen(function* () {
      const dir = folder();
      const path = join(dir, 'desk.json');
      for (let n = 1; n <= 50; n++) {
        writeFileSync(`${path}.${process.pid}.${n}.tmp`, 'half', { mode: 0o644 });
      }
      yield* replaceFile(path, 'new', { mode: 0o600 });
      assert.strictEqual(readFileSync(path, 'utf8'), 'new');
      assert.strictEqual(statSync(path).mode & 0o777, 0o600);
    }),
  );

  it.effect('leaves no draft when it fails, and says what Node said', () =>
    Effect.gen(function* () {
      const dir = folder();
      writeFileSync(join(dir, 'taken'), '');
      const path = join(dir, 'desk.json');
      const refused = yield* Effect.flip(replaceFile(join(dir, 'taken', 'desk.json'), 'text'));
      assert.strictEqual(refused._tag, 'DiskRefused');
      assert.match(refused.message, /^ENOTDIR: /);
      yield* Effect.flip(replaceFile(path, null as unknown as string));
      assert.deepStrictEqual(readdirSync(dir), ['taken']);
    }),
  );
});

it.effect(
  'a sweep removes the drafts of dead processes for the files that it is told, and nothing else',
  () =>
    Effect.gen(function* () {
      const dir = folder();
      const kept = ['7.json', '8.json.8.1.tmp', 'budget.2026.12.tmp', 'notes.tmp', 'x.7.tmp.json'];
      for (const name of [...kept, '7.json.7.1.tmp', 'waiter.lock.7.12.tmp'])
        writeFileSync(join(dir, name), '');
      const files = /^(\d+\.json|waiter\.lock)$/;
      yield* sweepDrafts(dir, files, (pid) => Effect.succeed(pid === 8));
      assert.deepStrictEqual(readdirSync(dir).sort(), kept);
      yield* sweepDrafts(join(dir, 'absent'), files, () => Effect.succeed(false));
    }),
);
