import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { isRecord } from '../../http.ts';
import { parseAnswer } from '../herdr/herdr.ts';
import { type Choice, FAMILIES, isBuild, type Kind } from './table.ts';

/** What a helper answers. The other fields of a record come from the command. */
export const Answer = z.object({
  status: z.enum(['done', 'blocked', 'failed']),
  summary: z.string().min(1),
  tests: z.string(),
  openQuestions: z.array(z.string()),
});
const ANSWER_SCHEMA = JSON.stringify(z.toJSONSchema(Answer, { target: 'draft-7' }));

export type Job = Choice & {
  kind: Kind;
  cwd: string;
  /** A folder without files of the repository. */
  folder: string;
  /** The names of the files below `cwd`, for a harness that cannot list a folder. */
  fileList?: string;
  seconds: number;
  /** The id of the session: a new one, or that of the run to go on with. */
  session: string;
  isResumed: boolean;
};
type Start = { bin: string; args: string[]; cwd: string };

export type End =
  /** `refused` are the steps that the harness did not allow, after which the model went on. */
  | { kind: 'answer'; answer: unknown; text: string; refused: string[] }
  /** A refused step ended the run. */
  | { kind: 'refused'; what: string }
  | { kind: 'error'; message: string };
type Output = { code: number | null; printed: string; complaint: string };

type Harness = {
  start(job: Job): Start;
  /** For an output of any size: what `read` needs this line for. Of each use only the last line is kept. */
  useOf?: (line: string) => string | undefined;
  read(output: Output): End & { session?: string };
};

const MOST_OF_STEP = 200;

const asText = (value: unknown) => (typeof value === 'string' ? value : '');

const complaintOf = ({ code, complaint }: Output) =>
  complaint.trim().slice(-500) || `it ended with code ${code} and said nothing`;
const silent = (output: Output): End => ({ kind: 'error', message: complaintOf(output) });

/** What a refused step was about. What it would have written stays out, because that can hold a secret. */
function aboutStep(input: unknown): string {
  const { command, file_path, url } = isRecord(input) ? input : {};
  return [command, file_path, url].map(asText).join('').slice(0, MOST_OF_STEP);
}

const claude: Harness = {
  start({ kind, model, cwd, session, isResumed }) {
    const [name, effort] = model.split(':');
    const tools = [
      'Read',
      'Grep',
      'Glob',
      ...(kind === 'research-web' ? ['WebSearch', 'WebFetch'] : []),
    ].join();
    return {
      bin: 'claude',
      cwd,
      args: [
        '-p',
        '--model',
        name,
        ...(effort ? ['--effort', effort] : []),
        '--output-format',
        'json',
        '--json-schema',
        ANSWER_SCHEMA,
        isResumed ? '--resume' : '--session-id',
        session,
        '--strict-mcp-config',
        // His settings hold in both modes. Nobody is there to ask, so each `ask` rule refuses.
        '--permission-prompts',
        'none',
        ...(isBuild(kind)
          ? ['--permission-mode', 'auto']
          : ['--permission-mode', 'dontAsk', '--tools', tools, '--allowed-tools', tools]),
      ],
    };
  },
  read(output) {
    const found = parseAnswer(output.printed);
    if (!found) return silent(output);
    const text = asText(found.result);
    // `subtype` says "success" also when the run failed.
    if (found.is_error !== false || output.code !== 0)
      return { kind: 'error', message: text || complaintOf(output) };
    const denials = Array.isArray(found.permission_denials)
      ? found.permission_denials.filter(isRecord)
      : [];
    return {
      kind: 'answer',
      answer: found.structured_output,
      text,
      refused: denials.map(({ tool_name, tool_input }) =>
        `${asText(tool_name)} ${aboutStep(tool_input)}`.trim(),
      ),
    };
  },
};

const textOf = (message: Record<string, unknown>) =>
  (Array.isArray(message.content) ? message.content : [])
    .filter(isRecord)
    .filter(({ type }) => type === 'text')
    .map(({ text }) => asText(text))
    .join('\n');

const isFromModel = (message: unknown): message is Record<string, unknown> =>
  isRecord(message) && message.role === 'assistant';

const pi: Harness = {
  start: ({ kind, model, cwd, session }) => ({
    bin: 'pi',
    cwd,
    args: [
      '-p',
      '--mode',
      'json',
      '--model',
      `openai-codex/${model}`,
      '--session-id',
      session,
      // Pi has no rules of its own, and `--tools` alone keeps the tools of MCP servers.
      '--tools',
      `read,grep,find,ls${isBuild(kind) ? ',bash,edit,write' : ''}`,
      '--no-mcp',
      '--no-extensions',
      '--no-approve',
    ],
  }),
  // While a command runs, Pi prints the end of its output again and again, which can be gigabytes in one build.
  useOf(line) {
    const { type, message } = parseAnswer(line) ?? {};
    if (type === 'agent_settled') return 'end';
    return type === 'message_end' && isFromModel(message) ? 'message' : undefined;
  },
  read(output) {
    const events = output.printed.split('\n').map(parseAnswer).filter(isRecord);
    const last = events
      .flatMap(({ type, message }) =>
        type === 'message_end' && isFromModel(message) ? [message] : [],
      )
      .at(-1);
    if (!last) return silent(output);
    if (last.stopReason !== 'stop')
      return {
        kind: 'error',
        message: asText(last.errorMessage) || `it ended early (${asText(last.stopReason)})`,
      };
    if (output.code !== 0 || !events.some(({ type }) => type === 'agent_settled'))
      return silent(output);
    const text = textOf(last);
    const block = [...text.matchAll(/```json\n([\s\S]*?)\n```/g)].at(-1)?.[1];
    return { kind: 'answer', answer: parseAnswer(block ?? text), text, refused: [] };
  },
};

/** The deny list of the user and what a helper may not do on top. `--settings` replaces the saved list, so without it nothing starts. */
function agySettings(): string {
  const path = join(homedir(), '.gemini', 'antigravity-cli', 'settings.json');
  const { permissions } = parseAnswer(readFileSync(path, 'utf8')) ?? {};
  const deny = isRecord(permissions) ? permissions.deny : undefined;
  if (!Array.isArray(deny))
    throw new Error(
      `${path} has no permissions.deny, so agy does not start without the rules of the user`,
    );
  const dotfiles = process.env.DOTFILES_HOME || join(homedir(), 'dotfiles');
  const secrets = [
    ...['.ssh', '.aws', '.gnupg', '.pi/agent'].map((name) => join(homedir(), name)),
    join(dotfiles, 'ssh', 'config'),
  ];
  return JSON.stringify({
    permissions: {
      deny: [
        ...deny,
        'command(*)',
        'write_file(*)',
        ...secrets.map((path) => `read_file(${path})`),
      ],
    },
  });
}

const agy: Harness = {
  start: ({ model, folder, seconds, session, isResumed }) => ({
    bin: 'agy',
    // Another folder keeps the AGENTS.md of the repository out of the prompt.
    cwd: folder,
    args: [
      '--no-server',
      '--settings',
      agySettings(),
      '--model',
      model,
      '--disable-slash-commands',
      '--print-timeout',
      `${Math.ceil(seconds)}s`,
      '--output-format',
      'json',
      '--json-schema',
      ANSWER_SCHEMA,
      ...(isResumed ? ['--conversation', session] : []),
    ],
  }),
  read(output) {
    const found = parseAnswer(output.printed);
    if (!found) return silent(output);
    const session =
      typeof found.conversation_id === 'string' && found.conversation_id
        ? { session: found.conversation_id }
        : {};
    const text = asText(found.response);
    if (output.code !== 0 || found.status !== 'SUCCESS')
      return {
        ...session,
        kind: 'error',
        message: asText(found.error) || complaintOf(output),
      };
    // Such a run ends with exit 0 and SUCCESS.
    const denied = Array.isArray(found.denied_actions) ? found.denied_actions.filter(isRecord) : [];
    if (denied.length)
      return {
        ...session,
        kind: 'refused',
        what: denied.map(({ action }) => asText(action)).join(', '),
      };
    return { ...session, kind: 'answer', answer: found.structured_output, text, refused: [] };
  },
};

const HARNESSES = { claude, pi, agy };
export const harnessOf = ({ family }: Choice): Harness => HARNESSES[FAMILIES[family].harness];

/** `agy` cuts the middle out of a longer prompt. */
const MOST_BYTES = 150_000;

/** `agy` lists a folder only with a command, and those are refused. */
export const canList = ({ family }: Choice) => FAMILIES[family].harness !== 'agy';

export function promptFor(
  { kind, family, cwd, fileList }: Job,
  task: string,
  brief: string,
): string {
  const { harness } = FAMILIES[family];
  const limits = isBuild(kind)
    ? 'Commit your work on the branch that is checked out. Do not push, merge, open a pull request, or send or post anything: the EA does that. Leave nothing running.'
    : `You only read files${kind === 'research-web' ? ' and search the web' : ''}. Commands and file writes are refused, so try none, and put what you could not check into openQuestions.`;
  const prompt = `You help the EA of a user with one piece of work: the task "${task}", of the kind "${kind}". Nobody can answer you while you work.

- Work in ${cwd}${harness === 'agy' ? ', which is not your current folder: name its files by absolute path' : ''}.${fileList ? `\n- You cannot list a folder. ${fileList} names every file there that git does not ignore.` : ''}
- ${limits}
- Open no file that holds a credential.
- Your answer has four fields. status: "done", "blocked" when something that you lack stops you, or "failed". summary: your whole answer in Markdown, because nobody sees anything else that you write. tests: what you ran and how it went, or an empty text. openQuestions: a list, which can be empty.${harness === 'pi' ? '\n- End with these fields as one JSON object in a block that begins with ```json.' : ''}

The brief:

${brief}`;
  if (harness === 'agy' && Buffer.byteLength(prompt) > MOST_BYTES)
    throw new Error(
      `the brief is too long for agy (over ${MOST_BYTES / 1000} KB): name long material as a file`,
    );
  return prompt;
}
