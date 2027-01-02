import { execFile } from 'node:child_process';
import * as Effect from 'effect/Effect';
import { z } from 'zod';
import { tied } from '../child.ts';

const providers = new Map(
  Object.entries({
    claude: 'Claude',
    codex: 'ChatGPT',
    antigravity: 'Antigravity',
    cursor: 'Cursor',
    amp: 'Amp',
    capy: 'Capy',
    copilot: 'Copilot',
    devin: 'Devin',
    nexus: 'Fireworks Nexus',
    grok: 'Grok',
    muse: 'Muse Code',
    ollama: 'Ollama',
    opencode: 'OpenCode',
    openrouter: 'OpenRouter',
    vercel: 'Vercel',
    zai: 'Z.ai',
  }),
);
const resources = new Set([
  'session',
  'weekly',
  'monthly',
  'daily',
  'sonnet',
  'fable',
  'extraUsage',
  'spark',
  'sparkWeekly',
  'geminiSession',
  'geminiWeekly',
  'argonWeekly',
  'nonGeminiSession',
  'nonGeminiWeekly',
  'totalUsage',
  'modelCredits',
  'grokBot',
  'autoUsage',
  'apiUsage',
  'onDemand',
  'requests',
  'credits',
  'agentUsage',
  'orbHours',
  'free',
  'reviewCredits',
  'machineMinutes',
  'premiumCredits',
  'chat',
  'completions',
  'orgCredits',
  'orgSpend',
  'extraUsageBalance',
  'purchasedCredits',
  'balance',
  'keyLimit',
  'webSearches',
]);
const record = z.record(z.string(), z.unknown());
const envelope = z.object({ schema: z.literal('openusage.limits.v2'), providers: record });
const instant = z.iso.datetime({ offset: true }).transform(Date.parse);
const account = z.object({ fetchedAt: instant, resources: record });
const resource = z.object({
  kind: z.enum(['consumption', 'balance']),
  limit: z.number().positive(),
  utilization: z.number().nonnegative(),
  resetsAt: instant.nullish(),
  windowSeconds: z.number().positive().nullish(),
});

export function parseUsage(stdout: string) {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    return [];
  }
  const data = envelope.safeParse(json);
  if (!data.success) return [];
  return Object.entries(data.data.providers).flatMap(([id, value]) => {
    const name = providers.get(id.split('@')[0]);
    const parsed = account.safeParse(value);
    if (!name || !parsed.success) return [];
    const limits = Object.entries(parsed.data.resources).flatMap(([key, raw]) => {
      const limit = resource.safeParse(raw);
      if (!resources.has(key) || !limit.success) return [];
      const { utilization, resetsAt, windowSeconds } = limit.data;
      return [
        {
          name: key[0].toUpperCase() + key.slice(1).replace(/[A-Z]/g, ' $&'),
          used: utilization,
          ...(resetsAt != null && { resetsAt }),
          ...(windowSeconds != null && { windowSeconds }),
        },
      ];
    });
    return limits.length ? [{ name, fetchedAt: parsed.data.fetchedAt, limits }] : [];
  });
}

export type Plan = ReturnType<typeof parseUsage>[number];

/** The command of OpenUsage, which prints what the app fetched last. */
export const openUsage = () =>
  process.env.AGENT_PAGES_OPENUSAGE ?? '/Applications/OpenUsage.app/Contents/Helpers/openusage';

export function readUsage(program: string) {
  return Effect.callback<Plan[]>((resume) => {
    const child = execFile(
      program,
      [],
      { timeout: 3000, killSignal: 'SIGKILL' },
      (error, stdout) => {
        end();
        resume(Effect.succeed(error ? [] : parseUsage(stdout)));
      },
    );
    const end = tied(child);
    return Effect.sync(end);
  });
}

export function sharedUsage(read: Effect.Effect<Plan[]>) {
  return Effect.cachedWithTTL(read, '1 minute');
}
