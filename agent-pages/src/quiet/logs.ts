import { readdirSync, statSync } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { isRecord } from '../../http.ts';

/** The log of an agent of Claude Code. Its text is private, so only its time and a yes or a no leave this file. */
export type Log = {
  /** The id of a helper, or null for the EA itself. */
  helper: string | null;
  /** When it last changed. */
  at: number;
  /** Whether it stops in the middle of a turn. A log that still moves counts as such. */
  isOpen: boolean;
};

/** The calls with which a helper ends. */
const ENDS = new Set(['SubagentHandback', 'StructuredOutput']);
/** The calls that wait for the user or for another helper, whose own log says how it goes. */
const WAITS = new Set(['AskUserQuestion', 'ExitPlanMode', 'Agent', 'Task']);
/** An entry can have several megabytes, so most looks should need only the smallest of these. */
const TAILS = [64 * 1024, 4 * 1024 * 1024, 64 * 1024 * 1024];

const block = z.object({
  type: z.string(),
  id: z.string().optional(),
  name: z.string().optional(),
  tool_use_id: z.string().optional(),
});
const turn = z.object({
  type: z.enum(['user', 'assistant']),
  message: z.object({
    stop_reason: z.string().nullish(),
    content: z.union([z.string().transform(() => []), z.array(block)]),
  }),
});

/** Whether these lines stop in the middle of a turn, or undefined when that is further up. What nobody can tell is a no. */
function stopsInside(lines: string[]): boolean | undefined {
  let answered: string | undefined;
  for (const line of lines.toReversed()) {
    if (!line.includes('"assistant"') && !line.includes('"user"')) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      return false;
    }
    if (!isRecord(entry) || (entry.type !== 'user' && entry.type !== 'assistant')) continue;
    const parsed = turn.safeParse(entry);
    if (!parsed.success) return false;
    const { content, stop_reason } = parsed.data.message;
    if (parsed.data.type === 'user') {
      if (answered) continue;
      answered = content.find((b) => b.type === 'tool_result')?.tool_use_id;
      // A message without a result can also be a stop by the user, or a command that gets no answer.
      if (!answered) return false;
      continue;
    }
    const calls = content.filter((b) => b.type === 'tool_use');
    if (!answered) {
      return (
        stop_reason === 'tool_use' &&
        !calls.some(({ name = '' }) => ENDS.has(name) || WAITS.has(name))
      );
    }
    const call = calls.find(({ id }) => id === answered);
    if (call) return !ENDS.has(call.name ?? '');
  }
  return undefined;
}

async function tailOf(file: FileHandle, start: number, size: number): Promise<string> {
  const data = Buffer.alloc(size - start);
  const { bytesRead } = await file.read(data, 0, data.length, start);
  return data.toString('utf8', 0, bytesRead);
}

async function readIsOpen(path: string): Promise<boolean> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    for (const length of TAILS) {
      const start = Math.max(0, size - length);
      const lines = (await tailOf(file, start, size)).split('\n');
      if (lines.pop() !== '') return false;
      if (start > 0) lines.shift();
      const isOpen = stopsInside(lines);
      if (isOpen !== undefined) return isOpen;
      if (start === 0) return false;
    }
    return false;
  } finally {
    await file.close();
  }
}

const known = new Map<string, { at: number; isOpen: boolean }>();

/** Reads an end once for each time of the file. */
async function isOpenAt(path: string, at: number): Promise<boolean> {
  const before = known.get(path);
  if (before?.at === at) return before.isOpen;
  const isOpen = await readIsOpen(path).catch(() => false);
  known.set(path, { at, isOpen });
  return isOpen;
}

function helperLogs(main: string): string[] {
  const folder = join(main.slice(0, -'.jsonl'.length), 'subagents');
  try {
    return readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((name) => /^agent-[\w-]+\.jsonl$/.test(basename(name)))
      .map((name) => join(folder, name));
  } catch {
    return [];
  }
}

/**
 * The logs of an EA, whose own one is `main`, and of its helpers. One from before `startedAt` is of a process that
 * ended, so it is over however it stops. One that changed after `movedSince` is not read.
 */
export function readLogs(
  main: string,
  { startedAt, movedSince }: { startedAt: number; movedSince: number },
): Promise<Log[]> {
  const logs = [main, ...helperLogs(main)].flatMap((path) => {
    const time = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
    return time === undefined ? [] : [{ path, at: Math.trunc(time) }];
  });
  return Promise.all(
    logs.map(async ({ path, at }) => ({
      helper: path === main ? null : basename(path, '.jsonl').slice('agent-'.length),
      at,
      isOpen: at >= startedAt && (at > movedSince || (await isOpenAt(path, at))),
    })),
  );
}
