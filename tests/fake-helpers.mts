// Stands in for `claude`, `pi`, `agy` and `codex`: each answers in the form that the real one printed on 2026-12-31.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export type Program = 'claude' | 'pi' | 'agy' | 'codex';
type Answer = { status: string; summary: string; tests: string; openQuestions: string[] };
export type Does = {
  /** Percent left of the week. Null answers the question about the limit with nothing that a program can read. */
  left?: number | null;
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
  /** Works until it is ended. */
  hangs?: boolean;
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
  for (const name of ['claude', 'pi', 'agy', 'codex']) {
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
    /** Each run of a model so far, without the questions about the limits. */
    starts: (): Start[] => readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
  };
}

function speak(folder: string, name: Program, args: string[]): void {
  const does: Does = JSON.parse(readFileSync(join(folder, 'behaviour.json'), 'utf8'))[name] ?? {};
  const write = (value: object) => process.stdout.write(`${JSON.stringify(value)}\n`);
  const valueOf = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const left = does.left === undefined ? 80 : does.left;

  if (name === 'codex') {
    createInterface(process.stdin).on('line', (line) => {
      const { id, method } = JSON.parse(line);
      if (method === 'initialize') write({ id, result: { userAgent: 'codex' } });
      if (method !== 'account/rateLimits/read') return;
      if (left === null) write({ id, error: { code: -32600, message: 'codex account authentication required to read rate limits' } });
      else write({ id, result: { ordinaryUsageAllowed: true, rateLimits: { limitId: 'codex', primary: { usedPercent: 100 - left, windowDurationMins: 10080, resetsAt: 1799373243 }, secondary: null, rateLimitReachedType: null } } });
    });
    return;
  }
  if (name === 'claude' && args.includes('/usage')) {
    const result = left === null ? 'Usage is not available right now.' : `You are currently using your subscription to power your Claude Code usage

Current session: 10% used · resets Dec 31, 2026 at 11pm (America/New_York)
Current week (all models): ${100 - left}% used · day 5 of 7 · resets Jan 3, 2027 at 2am (America/New_York)
Current week (Fable): 97% used · resets Jan 3, 2027 at 2am (America/New_York)

Last 24h · 4930 requests · 24 sessions
  77%  Start fresh when you switch tasks · run /clear`;
    write({ is_error: false, subtype: 'success', result });
    return;
  }
  if (name === 'agy' && args[0] === 'usage') {
    const bucket = (id: string, window: string, of: number) => ({ id, window, remaining_fraction: of / 100, reset_time: '2027-01-03T23:35:46Z' });
    write(left === null ? { status: 'ERROR' } : { status: 'SUCCESS', command: { name: 'usage', data: { groups: [
      { name: 'Gemini Models', buckets: [bucket('gemini-weekly', 'weekly', left), bucket('gemini-5h', '5h', 99)] },
      { name: 'Claude and GPT models', buckets: [bucket('3p-weekly', 'weekly', does.leftOfClaude ?? 98), bucket('3p-5h', '5h', 97)] },
    ] } } });
    return;
  }

  const input = readFileSync(0, 'utf8');
  appendFileSync(join(folder, 'log'), `${JSON.stringify({ name, pid: process.pid, args, cwd: process.cwd(), env: Object.keys(process.env), input, ...(name === 'agy' && { files: Object.fromEntries(readdirSync('.').map((file) => [file, readFileSync(file, 'utf8')])) }) })}\n`);
  if (does.dies) process.exit(1);
  if (does.hangs) {
    setInterval(() => {}, 1000);
    return;
  }
  if (does.commits) {
    execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '--allow-empty', '-m', does.commits]);
  }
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

if (import.meta.main) speak(process.argv[2], process.argv[3] as Program, process.argv.slice(4));
