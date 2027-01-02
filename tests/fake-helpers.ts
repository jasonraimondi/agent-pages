// Stands in for `claude`, `pi`, `agy` and OpenUsage: each answers in the form that the real one printed.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, existsSync, fchmodSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { which } from '../agent-pages/hosts.ts';

export type Program = 'claude' | 'pi' | 'agy';
type Answer = { status: string; summary: string; tests: string; openQuestions: string[] };
export type Does = {
  /** Percent left of the week. Null is for a plan that nobody can tell of. */
  left?: number | null;
  /** How many minutes ago OpenUsage read the plan. That of `agy` is from long ago, unless this says otherwise. */
  readAgo?: number;
  /** The same for Claude inside `agy`. */
  leftOfClaude?: number;
  answer?: Partial<Answer>;
  /** Replaces the whole answer of the model. */
  says?: string;
  /** Ends the run with this error, in the way of the program. */
  error?: string;
  /** Has a step refused, in the way of the program. */
  refused?: boolean;
  /** Commits a file with this message. */
  commits?: string;
  /** Has `pi` run a command with much output before it answers. */
  isNoisy?: boolean;
  /** Leaves an output that nobody can read. */
  isUnreadable?: boolean;
  /** Works until it is ended. */
  hangs?: boolean;
  /** Goes on after a SIGTERM. */
  isDeaf?: boolean;
  /** Starts programs that go on, in each of the ways that `claude` has, and writes their numbers to this file. */
  leaves?: string;
  /** How many seconds it needs to tell its limits. */
  slow?: number;
  /** Dies without a word. */
  dies?: boolean;
};
export type Start = {
  name: Program; pid: number; args: string[]; cwd: string; env: string[]; input: string;
  /** What its folder holds, for `agy`. */
  files?: Record<string, string>;
};

const ANSWER: Answer = { status: 'done', summary: 'The shop has three pages.', tests: '', openQuestions: [] };
export const CONVERSATION = 'c0ffee00-0000-4000-8000-000000000001';

/** Writes the four programs into `folder`, which goes first on the `PATH`. */
export function fakeHelpers(folder: string, first: Partial<Record<Program, Does>> = {}) {
  mkdirSync(folder, { recursive: true });
  const [behaviour, log] = ['behaviour.json', 'log'].map((name) => join(folder, name));
  for (const name of ['claude', 'pi', 'agy', 'openusage']) {
    writeFileSync(join(folder, name), `#!/bin/sh\nexec '${process.execPath}' '${import.meta.filename}' '${folder}' ${name} "$@"\n`, { mode: 0o755 });
  }
  writeFileSync(log, '');
  let all = first;
  const set = (more: Partial<Record<Program, Does>>) => {
    all = { ...all, ...more };
    writeFileSync(behaviour, JSON.stringify(all));
  };
  set({});
  return {
    set,
    env: { AGENT_PAGES_OPENUSAGE: join(folder, 'openusage') },
    /** Each run of a model so far, without the questions about the limits. */
    starts: (): Start[] => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
  };
}

/**
 * Puts a program into `folder`, on the `PATH`, that says which processes called `name` with `argument`, and holds them
 * until `open`. Then it goes on as the program that it stands before. It gives up after a minute, or when `folder` is gone.
 */
export function gate(folder: string, name: string, argument: string) {
  const [program, before, calls, opened] = ['', '.before', '.calls', '.open'].map((end) => join(folder, `${name}${end}`));
  if (existsSync(program)) renameSync(program, before);
  const real = existsSync(before) ? before : which(name)!;
  writeFileSync(calls, '');
  writeFileSync(program, `#!/bin/sh
case " $* " in *" ${argument} "*) echo "$PPID" >>'${calls}'; i=0; while [ ! -e '${opened}' ]; do [ -d '${folder}' ] && [ $i -lt 1200 ] || exit 1; i=$((i+1)); /bin/sleep 0.05; done;; esac
exec '${real}' "$@"
`, { mode: 0o755 });
  return {
    callers: () => readFileSync(calls, 'utf8').split('\n').filter(Boolean).map(Number),
    open: () => writeFileSync(opened, ''),
  };
}

/** When each window of OpenUsage and of `agy` starts again. */
export const RESETS = '2099-01-03T23:35:46.000Z';

function showUsage(all: Partial<Record<Program, Does>>): void {
  const account = ({ left = 80, leftOfClaude = 98, readAgo = 1 }: Does, windows: [session: string, week: string][]) => {
    if (left === null) return null;
    const limit = (of: number, windowSeconds: number) => ({ kind: 'consumption', limit: 100, utilization: (100 - of) / 100, resetsAt: RESETS, windowSeconds });
    const resources = Object.fromEntries(windows.flatMap(([session, week], i) => [[session, limit(99, 18_000)], [week, limit(i ? leftOfClaude : left, 604_800)]]));
    return { fetchedAt: new Date(Date.now() - readAgo * 60_000).toISOString(), resources };
  };
  const providers = {
    'claude@12345678': account(all.claude ?? {}, [['session', 'weekly']]),
    'codex@12345678': account(all.pi ?? {}, [['session', 'weekly']]),
    'antigravity@12345678': account({ readAgo: 3 * 24 * 60, ...all.agy }, [['geminiSession', 'geminiWeekly'], ['nonGeminiSession', 'nonGeminiWeekly']]),
  };
  process.stdout.write(JSON.stringify({ schema: 'openusage.limits.v2', providers }));
}

async function leaveBehind(file: string) {
  const ownGroup = { detached: true, stdio: 'ignore' } as const;
  const shell = process.env.CLAUDE_CODE_SHELL ?? '/bin/sh';
  const inGroup = spawn('/bin/sleep', ['120'], { stdio: 'ignore' });
  const marked = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120_000)'], ownGroup);
  const background = spawn(shell, ['-c', 'exec /bin/sleep 120'], ownGroup);
  const orphaned = `${file}.orphan`;
  await once(spawn(shell, ['-c', '/bin/sleep 120 & echo $! >"$0"', orphaned], ownGroup), 'exit');
  for (const child of [inGroup, marked, background]) child.unref();
  writeFileSync(file, JSON.stringify([inGroup.pid, marked.pid, background.pid, Number(readFileSync(orphaned, 'utf8'))]));
}

/** Repeats the output so far, as `pi` does ten times a second, and then a line that is too long for one string but takes no room on the disk. */
function makeNoise(write: (value: object) => void) {
  const partialResult = { content: [{ type: 'text', text: 'ok: a page\n'.repeat(5_000) }] };
  for (let i = 0; i < 100; i++) write({ type: 'tool_execution_update', toolCallId: 'call_1', toolName: 'bash', partialResult });
  execFileSync('dd', ['if=/dev/null', 'bs=1048576', 'seek=600'], { stdio: ['ignore', 1, 'ignore'] });
  process.stdout.write('\n');
}

async function speak(folder: string, name: Program, args: string[]): Promise<void> {
  const does: Does = JSON.parse(readFileSync(join(folder, 'behaviour.json'), 'utf8'))[name] ?? {};
  const write = (value: object) => process.stdout.write(`${JSON.stringify(value)}\n`);
  const valueOf = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const left = does.left === undefined ? 80 : does.left;

  if (name === 'agy' && args[0] === 'usage') {
    if (does.slow) execFileSync('/bin/sleep', [String(does.slow)]);
    const bucket = (id: string, window: string, of: number) => ({ id, window, remaining_fraction: of / 100, reset_time: RESETS });
    write(left === null ? { status: 'ERROR' } : { status: 'SUCCESS', command: { name: 'usage', data: { groups: [
      { name: 'Gemini Models', buckets: [bucket('gemini-weekly', 'weekly', left), bucket('gemini-5h', '5h', 99)] },
      { name: 'Claude and GPT models', buckets: [bucket('3p-weekly', 'weekly', does.leftOfClaude ?? 98), bucket('3p-5h', '5h', 97)] },
    ] } } });
    return;
  }

  const input = readFileSync(0, 'utf8');
  appendFileSync(join(folder, 'log'), `${JSON.stringify({ name, pid: process.pid, args, cwd: process.cwd(), env: Object.keys(process.env), input, ...(name === 'agy' && { files: Object.fromEntries(readdirSync('.').map((file) => [file, readFileSync(file, 'utf8')])) }) })}\n`);
  if (does.isDeaf) process.on('SIGTERM', () => {});
  if (does.leaves) await leaveBehind(does.leaves);
  if (does.dies) process.exit(1);
  if (does.hangs) {
    setInterval(() => {}, 1000);
    return;
  }
  if (does.commits) {
    execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '--allow-empty', '-m', does.commits]);
  }
  if (does.isUnreadable) fchmodSync(1, 0);
  const answer = { ...ANSWER, ...does.answer };
  if (name === 'claude') {
    const session_id = valueOf('--session-id') ?? valueOf('--resume');
    const permission_denials = does.refused ? [{ tool_name: 'Bash', tool_input: { command: 'shop deploy' } }] : [];
    if (does.error) write({ is_error: true, subtype: 'success', session_id, result: does.error });
    else write({ is_error: false, subtype: 'success', session_id, result: does.says ?? '', permission_denials, ...(does.says === undefined && { structured_output: answer }) });
    process.exitCode = does.error ? 1 : 0;
  }
  if (name === 'pi') {
    const text = does.says ?? `I looked at it.\n\n\`\`\`json\n${JSON.stringify(answer, null, 2)}\n\`\`\``;
    write({ type: 'session', version: 3, id: valueOf('--session-id'), cwd: process.cwd() });
    write({ type: 'message_end', message: { role: 'user', content: [{ type: 'text', text: input }] } });
    if (does.isNoisy) makeNoise(write);
    write({ type: 'message_end', message: does.error
      ? { role: 'assistant', content: [], stopReason: 'error', errorMessage: does.error }
      : { role: 'assistant', content: [{ type: 'thinking', thinking: 'Hm.' }, { type: 'text', text }], stopReason: 'stop' } });
    write({ type: 'agent_settled', aborted: false });
  }
  if (name === 'agy') {
    const conversation_id = valueOf('--conversation') ?? CONVERSATION;
    if (does.error) write({ conversation_id, status: 'ERROR', error: does.error, response: '' });
    else if (does.refused) write({ conversation_id, status: 'SUCCESS', response: '', denied_actions: [{ action: 'command', display_name: 'Bash' }] });
    else write({ conversation_id, status: 'SUCCESS', response: does.says ?? JSON.stringify(answer), ...(does.says === undefined && { structured_output: answer }) });
    process.exitCode = does.error ? 3 : 0;
  }
}

if (import.meta.main) {
  const [folder, name, ...args] = process.argv.slice(2);
  if (name === 'openusage') showUsage(JSON.parse(readFileSync(join(folder, 'behaviour.json'), 'utf8')));
  else await speak(folder, name as Program, args);
}
