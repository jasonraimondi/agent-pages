import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import { z } from 'zod';
import { which } from '../../hosts.ts';
import { tied } from '../child.ts';
import { openUsage, type Plan, readUsage, sharedUsage } from '../usage/usage.ts';
import type { Family } from './table.ts';

const ANSWER_MS = 30_000;
/** OpenUsage keeps the last numbers of a plan that it no longer reads. */
const OLD_MS = 60 * 60_000;

/** Percent. `left` is that of the fullest window, which resets at `resets`, and `week` that of the week. */
export type Left = { left: number; week: number; resets?: string } | { left: null; why: string };
type Window = { left: number; isWeek: boolean; resets?: string };

const NOT_FOR_HELPERS = [
  // With these a helper counts as the session of the EA, for the hooks of its harness and for the pages.
  'HC_TERMINAL_ID',
  'REX_BLOCK',
  'AI_NOTEBOOK_PATH',
  'CLAUDE_PID',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'EA_HANDOVER',
  // With a key a harness can bill its API in place of the plan.
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'OPENAI_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
];

export function helperEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of NOT_FOR_HELPERS) delete env[name];
  return env;
}

/** Nothing where the week is missing, because a window of some hours says little of a plan. */
function leftIn(windows: Window[]): Left | undefined {
  const week = windows.find(({ isWeek }) => isWeek)?.left;
  if (week === undefined) return undefined;
  const { left, resets } = windows.reduce((a, b) => (b.left < a.left ? b : a));
  return { left, week, ...(resets && { resets }) };
}

const percent = (fraction: number) => Math.max(0, Math.round(fraction * 100));

/** The plan of a family as OpenUsage names it, with its two windows. */
const SHOWN: Record<Family, { plan: string; session: string; week: string }> = {
  claude: { plan: 'Claude', session: 'Session', week: 'Weekly' },
  gpt: { plan: 'ChatGPT', session: 'Session', week: 'Weekly' },
  gemini: { plan: 'Antigravity', session: 'Gemini Session', week: 'Gemini Weekly' },
  'claude-in-agy': {
    plan: 'Antigravity',
    session: 'Non Gemini Session',
    week: 'Non Gemini Weekly',
  },
};

/** The models of Claude that also have a window of their own, as OpenUsage names it. */
const OWN_WINDOW = { sonnet: 'Sonnet', fable: 'Fable' };

/** What OpenUsage read of a plan within the last hour, or nothing. */
export function shownOf(
  plans: Plan[],
  family: Family,
  model: string | undefined,
  now: number,
): Left | undefined {
  const { plan, session, week } = SHOWN[family];
  const own = Object.entries(OWN_WINDOW)
    .filter(([name]) => family === 'claude' && model?.includes(name))
    .map(([, window]) => window);
  const limits = plans
    .filter(({ name, fetchedAt }) => name === plan && now - fetchedAt < OLD_MS)
    .flatMap((found) => found.limits)
    .filter(
      ({ name, resetsAt = Infinity }) => [session, week, ...own].includes(name) && resetsAt > now,
    );
  return leftIn(
    limits.map(({ name, used, resetsAt }) => ({
      left: percent(1 - used),
      isWeek: name === week,
      ...(resetsAt !== undefined && { resets: new Date(resetsAt).toISOString() }),
    })),
  );
}

const Quota = z.object({
  id: z.string(),
  window: z.string(),
  remaining_fraction: z.number(),
  reset_time: z.string().optional(),
});
const AgyUsage = z.object({
  command: z.object({
    data: z.object({ groups: z.array(z.object({ buckets: z.array(Quota) })) }),
  }),
});

/** What `agy` itself says of its plans. It answers without a model. */
const askAgy = Effect.callback<z.infer<typeof Quota>[]>((resume) => {
  const bin = which('agy');
  if (!bin) return resume(Effect.succeed([]));
  const options = {
    cwd: tmpdir(),
    env: helperEnv(),
    timeout: ANSWER_MS,
    killSignal: 'SIGKILL',
  } as const;
  const child = execFile(bin, ['usage', '--json'], options, (_error, stdout) => {
    end();
    resume(Effect.succeed(quotasIn(stdout)));
  });
  child.stdin?.end();
  const end = tied(child);
  return Effect.sync(end);
});

function quotasIn(printed: string) {
  try {
    const { groups } = AgyUsage.parse(JSON.parse(printed)).command.data;
    return groups.flatMap(({ buckets }) => buckets);
  } catch {
    return [];
  }
}

/** How the ids of the windows begin: `agy` has one plan for Gemini and one for the models of others. */
const POOL: Partial<Record<Family, string>> = { gemini: 'gemini-', 'claude-in-agy': '3p-' };

export type LeftOf = (family: Family, model?: string) => Effect.Effect<Left>;

/** Gives what tells how much is left of a plan. A run that waits for a place asks it again and again. */
export const readPlans: Effect.Effect<LeftOf> = Effect.gen(function* () {
  const shown = yield* sharedUsage(readUsage(openUsage()));
  const ofAgy = yield* Effect.cachedWithTTL(askAgy, '5 minutes');
  return Effect.fnUntraced(function* (family: Family, model?: string) {
    const found = shownOf(yield* shown, family, model, yield* Clock.currentTimeMillis);
    if (found) return found;
    const pool = POOL[family];
    if (!pool) return { left: null, why: 'OpenUsage has no number of the last hour' };
    const quotas = (yield* ofAgy).filter(({ id }) => id.startsWith(pool));
    const left = leftIn(
      quotas.map(({ window, remaining_fraction, reset_time }) => ({
        left: percent(remaining_fraction),
        isWeek: window === 'weekly',
        resets: reset_time,
      })),
    );
    return left ?? { left: null, why: 'neither OpenUsage nor agy tells it' };
  });
});
