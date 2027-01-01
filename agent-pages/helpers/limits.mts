// What is left of each plan, as the tool of that plan tells it. No file with a credential is opened.
import { type ChildProcess, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { which } from '../hosts.mts';
import { isRecord } from '../http.mts';
import { parseJson } from '../slack/process.mts';
import type { Family } from './table.mts';

const ANSWER_MS = 30_000;

/** Percent. `left` is that of the fullest window, which resets at `resets`, and `week` that of the week. */
export type Limit = { left: number; week?: number; resets?: string } | { left: null; why: string };
type Window = { left: number; isWeek: boolean; resets?: string };

/** The environment of a helper. With these variables the hooks of the harness take it for a session in the terminal of the EA. */
export function helperEnv(): NodeJS.ProcessEnv {
  const { HC_TERMINAL_ID, REX_BLOCK, AI_NOTEBOOK_PATH, ...env } = process.env;
  return env;
}

/** Runs a program until `read` finds the answer in what it printed, and then ends it. */
function ask<T>(name: string, args: string[], read: (printed: string) => T | undefined, input?: string): Promise<T> {
  const bin = which(name);
  if (!bin) return Promise.reject(new Error('it is not installed'));
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(bin, args, { cwd: tmpdir(), env: helperEnv(), stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'] });
    let printed = '';
    const end = (settle: () => void) => {
      clearTimeout(limit);
      child.kill('SIGKILL');
      settle();
    };
    const limit = setTimeout(() => end(() => reject(new Error('it did not answer in time'))), ANSWER_MS);
    child.stdout!.setEncoding('utf8').on('data', (data: string) => {
      printed += data;
      try {
        const found = read(printed);
        if (found !== undefined) end(() => resolve(found));
      } catch (err) {
        end(() => reject(err));
      }
    });
    child.on('error', (err) => end(() => reject(err)));
    child.on('close', () => end(() => reject(new Error('it ended without an answer'))));
    child.stdin?.on('error', () => {});
    child.stdin?.write(input!);
  });
}

function limitOf(windows: Window[]): Limit {
  const known = windows.filter(({ left }) => Number.isFinite(left));
  if (!known.length) throw new Error('it named no window of the plan');
  const fullest = known.reduce((a, b) => (b.left < a.left ? b : a));
  const week = known.find(({ isWeek }) => isWeek)?.left;
  return { left: fullest.left, ...(week !== undefined && { week }), ...(fullest.resets && { resets: fullest.resets }) };
}

/** Other lines tell of the week of one model, which the table does not use. */
const CLAUDE_WINDOW = /^Current (session|week \(all models\)): ([\d.]+)% used.*?(?:resets (.+))?$/gm;

const askClaude = () => ask('claude', ['-p', '/usage', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config'], (printed) => {
  const answer = parseJson(printed);
  if (!isRecord(answer)) return undefined;
  return limitOf([...String(answer.result).matchAll(CLAUDE_WINDOW)].map(([, name, used, resets]) => ({ left: 100 - Number(used), isWeek: name !== 'session', resets })));
});

const WEEK_MINUTES = 7 * 24 * 60;
const CODEX_ASKS = [
  { id: 1, method: 'initialize', params: { clientInfo: { name: 'ea-helper', version: '1' } } },
  { method: 'initialized' },
  { id: 2, method: 'account/rateLimits/read' },
].map((message) => `${JSON.stringify(message)}\n`).join('');

/** Pi cannot tell what is left, and Codex CLI is signed in to the same plan. */
const askCodex = () => ask('codex', ['app-server'], (printed) => {
  const answer = printed.split('\n').map(parseJson).find((message) => isRecord(message) && message.id === 2);
  if (!isRecord(answer)) return undefined;
  if (isRecord(answer.error)) throw new Error(String(answer.error.message));
  const limits = isRecord(answer.result) && answer.result.rateLimits;
  if (!isRecord(limits)) return limitOf([]);
  return limitOf([limits.primary, limits.secondary].filter(isRecord).map(({ usedPercent, windowDurationMins, resetsAt }) => ({
    left: limits.rateLimitReachedType ? 0 : 100 - Number(usedPercent),
    isWeek: windowDurationMins === WEEK_MINUTES,
    ...(typeof resetsAt === 'number' && { resets: new Date(resetsAt * 1000).toISOString() }),
  })));
}, CODEX_ASKS);

/** `pool` begins the id of each window: `agy` has one plan for Gemini and one for the models of others. */
const askAgy = (pool: string) => ask('agy', ['usage', '--json'], (printed) => {
  const answer = parseJson(printed) as { command?: { data?: { groups?: unknown } } } | null;
  if (!answer) return undefined;
  const groups = answer.command?.data?.groups;
  const buckets = (Array.isArray(groups) ? groups : []).flatMap((group) => (Array.isArray(group?.buckets) ? group.buckets : [])).filter(isRecord);
  return limitOf(buckets.filter(({ id }) => String(id).startsWith(pool)).map(({ window, remaining_fraction, reset_time }) => ({
    left: Math.round(Number(remaining_fraction) * 100), isWeek: window === 'weekly', resets: String(reset_time),
  })));
});

const ASK: Record<Family, () => Promise<Limit>> = {
  claude: askClaude, gpt: askCodex, gemini: () => askAgy('gemini-'), 'claude-in-agy': () => askAgy('3p-'),
};

const TOOL: Record<Family, string> = { claude: 'claude', gpt: 'codex', gemini: 'agy', 'claude-in-agy': 'agy' };

export const readLimit = (family: Family): Promise<Limit> =>
  ASK[family]().catch((err: Error) => ({ left: null, why: `${TOOL[family]}: ${err.message}` }));
