import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import * as Data from 'effect/Data';
import * as Effect from 'effect/Effect';

/** The disk refused, with the words of Node. */
export class DiskRefused extends Data.TaggedError('DiskRefused')<{
  cause: NodeJS.ErrnoException;
}> {
  override get message() {
    return this.cause.message;
  }
}

export const onDisk = <A,>(run: () => A): Effect.Effect<A, DiskRefused> =>
  Effect.try({
    try: run,
    catch: (cause) => new DiskRefused({ cause: cause as NodeJS.ErrnoException }),
  });

/** The permissions of a new file, before the umask. */
type Access = { mode?: number };

/** An older version gives a draft only the number of its process. */
const DRAFT = /^(.+?)\.(\d+)(?:\.\d+)?\.tmp$/;

/** Each draft gets a name of its own, so that two writes of one process cannot meet in one file. */
let drafts = 0;

/** Gives `use` a file that is whole on the disk, under a name that nobody reads. */
function withDraft<A>(path: string, text: string, { mode }: Access, use: (draft: string) => A): A {
  const draft = `${path}.${process.pid}.${++drafts}.tmp`;
  try {
    // A killed process that had the same pid can have left one.
    rmSync(draft, { force: true });
    const fd = openSync(draft, 'wx', mode);
    try {
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return use(draft);
  } finally {
    rmSync(draft, { force: true });
  }
}

/** Without this, a power loss can take back the new name of a file whose content is on the disk. */
function syncFolderOf(path: string): void {
  try {
    const fd = openSync(dirname(path), 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // The file is in place. A caller that heard of a failure would write it again, or never print what it claimed.
  }
}

/**
 * Puts `text` in the place of what is at `path`. A crash leaves the old file or the new one, each whole.
 * Once this is done, the new one also survives a power loss, unless the disk refused to sync the folder.
 */
export const replaceFile = (
  path: string,
  text: string,
  access: Access = {},
): Effect.Effect<void, DiskRefused> =>
  onDisk(() =>
    withDraft(path, text, access, (draft) => {
      renameSync(draft, path);
      syncFolderOf(path);
    }),
  );

/** Puts `text` at `path` unless a file is there. True for the one that did, and no interruption can hide that from it. */
export const createFile = (
  path: string,
  text: string,
  access: Access = {},
): Effect.Effect<boolean, DiskRefused> =>
  onDisk(() =>
    withDraft(path, text, access, (draft) => {
      try {
        linkSync(draft, path);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw err;
      }
      syncFolderOf(path);
      return true;
    }),
  );

/** Removes the drafts of killed processes in `folder`, for the files whose name matches `files`. */
export const sweepDrafts = Effect.fnUntraced(function* <R>(
  folder: string,
  files: RegExp,
  isAlive: (pid: number) => Effect.Effect<boolean, never, R>,
) {
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder)) {
    const [, file, pid] = DRAFT.exec(name) ?? [];
    if (file && files.test(file) && !(yield* isAlive(Number(pid)))) {
      yield* Effect.ignore(onDisk(() => rmSync(join(folder, name), { force: true })));
    }
  }
});
