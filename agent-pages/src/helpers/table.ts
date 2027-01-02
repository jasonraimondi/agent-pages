/** `claude-in-agy` has a plan of its own, and is the last resort for reading. `vendor` gets the files that the helper reads. */
export const FAMILIES = {
  claude: {
    harness: 'claude',
    vendor: 'anthropic',
    models: /^(opus|sonnet|haiku|fable|claude-)/,
    usual: 'opus:high',
  },
  gpt: { harness: 'pi', vendor: 'openai', models: /^gpt-/, usual: 'gpt-6.3-astra:high' },
  gemini: { harness: 'agy', vendor: 'google', models: /^gemini-/, usual: 'gemini-4-neon-high' },
  'claude-in-agy': {
    harness: 'agy',
    vendor: 'google',
    models: /^claude-/,
    usual: 'claude-opus-5-5-high',
  },
} as const;
export type Family = keyof typeof FAMILIES;
export const FAMILY_NAMES = Object.keys(FAMILIES) as Family[];
export type Choice = { family: Family; model: string };

/** The vendors that need a yes of the user for each tenant. Claude works in every one. */
export const VENDORS = ['openai', 'google'] as const;
export type Vendor = (typeof VENDORS)[number];

export const BUILDERS = ['gpt', 'claude'] as const;
export type Builder = (typeof BUILDERS)[number];

export const KINDS = [
  'build',
  'build-described',
  'looks',
  'review',
  'research-web',
  'research-code',
  'bulk',
] as const;
export type Kind = (typeof KINDS)[number];

const choice = (family: Family, model: string = FAMILIES[family].usual): Choice => ({
  family,
  model,
});
const [ASTRA, NEON, OPUS, LAST] = [
  choice('gpt'),
  choice('gemini'),
  choice('claude'),
  choice('claude-in-agy'),
];
const SOL = choice('gpt', 'gpt-6.2-sol:high');

const REVIEWERS: Record<Builder, Choice[]> = {
  gpt: [NEON, OPUS, ASTRA, LAST],
  claude: [ASTRA, NEON, OPUS, LAST],
};
/** The most helpers on one plan at once, over all desks. */
export const MOST_ON_A_PLAN = 3;

/** The order that the user approved. */
const TABLE: Record<Exclude<Kind, 'review'>, Choice[]> = {
  build: [ASTRA, OPUS],
  'build-described': [SOL, choice('claude', 'sonnet:high')],
  looks: [ASTRA, OPUS],
  'research-web': [NEON, ASTRA, OPUS, LAST],
  'research-code': [SOL, NEON, OPUS, LAST],
  bulk: [
    choice('gpt', 'gpt-6-luna'),
    choice('gemini', 'gemini-helium-medium'),
    choice('claude', 'haiku'),
    LAST,
  ],
};

/** The kinds that GPT and Claude share by what is left of each plan. */
const SHARED: readonly Kind[] = ['build', 'build-described'];
export const isBuild = (kind: Kind) => kind === 'looks' || SHARED.includes(kind);

/** What is left of a week has to differ by more than this, in percent, before Claude goes first. */
const ABOUT_EVEN = 5;

/** The choices for a kind of work, the first one first. `week` is what is left of a plan for the week, if that is known. */
export function choicesFor(
  kind: Kind,
  builtBy?: Builder,
  week: Partial<Record<Builder, number>> = {},
): Choice[] {
  if (kind === 'review') return builtBy ? REVIEWERS[builtBy] : [];
  const isClaudeFirst =
    SHARED.includes(kind) && (week.claude ?? 0) - (week.gpt ?? 100) > ABOUT_EVEN;
  return isClaudeFirst ? TABLE[kind].toReversed() : TABLE[kind];
}

/** Why a family cannot do a kind of work at all. */
export function unableTo(family: Family, kind: Kind): string | undefined {
  const { harness } = FAMILIES[family];
  if (isBuild(kind) && harness === 'agy') return 'agy only reads, so it builds nothing';
  if (isBuild(kind) && harness === 'pi')
    return 'Pi may not build until it has a guard that keeps the rules of the user, so it only reads';
  if (kind === 'research-web' && harness === 'pi')
    return 'GPT runs in Pi, which has no tool for the web yet';
  return undefined;
}
