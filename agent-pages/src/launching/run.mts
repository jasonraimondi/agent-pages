import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import * as Effect from 'effect/Effect';
import { isRecord } from '../../http.mts';
import { tenantName, tenantOf } from '../../tenant.mts';
import { shellQuote } from '../../unread.mts';
import { startOf } from '../handover/place.mts';
import { Herdr, parseAnswer } from '../herdr/herdr.mts';
import { Desks, type LaunchDesk } from './desks.mts';

/** The space of a repository: the one with its name, else one in its folder, else one in a worktree of it. */
function spaceOf(listed: string, tenant: string): string | undefined {
  const spaces = parseAnswer(listed)?.spaces;
  if (!Array.isArray(spaces)) return undefined;
  const local = spaces.filter(isRecord).filter((s) => typeof s.id === 'string' && !s.machine);
  const isWorktree = ({ folder }: Record<string, unknown>) =>
    typeof folder === 'string' && existsSync(folder) && tenantOf(folder) === tenant;
  const space =
    local.find((s) => s.name === tenantName(tenant)) ??
    local.find((s) => s.folder === tenant) ??
    local.find(isWorktree);
  return space?.id as string | undefined;
}

/** Herdr makes a new space, named after the folder, for an id that it does not know. */
const newSpace = (tenant: string) =>
  `sp${createHash('sha256').update(tenant).digest('hex').slice(0, 32)}`;

/** The terminal of an EA that runs now, or why there is none. `isUnclear` when one can have started all the same. */
type Run = { address?: string; error?: string; isUnclear?: boolean };

/** Runs an EA in a new terminal, whose name and label tell the EA before handover `h` from the one after it. `isFresh` when it comes to take the desk. */
export const runEa = Effect.fnUntraced(function* (
  id: string,
  { dir, tenant }: LaunchDesk,
  h: number,
  isFresh = false,
): Effect.fn.Return<Run, Error, Herdr | Desks> {
  const claude = (yield* Desks).findClaude();
  if (!claude) return { error: 'this server does not find the claude command.' };
  const herdr = yield* Herdr;
  const listed = yield* herdr.spaces();
  const space = (listed !== undefined && spaceOf(listed, tenant!)) || newSpace(tenant!);
  const name = h ? `ea-${id}-${h}` : `ea-${id}`;
  const labels = [
    `ea.desk=${id}`,
    'ea.by=page',
    ...(h ? [`ea.handover=${h}`] : []),
    `herdr.space=${space}`,
  ].flatMap((label) => ['--label', label]);
  // `exec` keeps the process number, so it is also that of Claude Code.
  const script = isFresh ? 'EA_HANDOVER="$2:$$" exec "$0" "$1"' : 'exec "$0" "$1"';
  // No text of the user or of an EA is in here.
  const prompt = `/ea The Briefs page started you for the desk ${shellQuote(dir)}. Begin with ea-page next on it.`;
  const { code, stdout, stderr } = yield* herdr.run([
    '--bg',
    '--json',
    '--no-parent',
    '--name',
    name,
    ...labels,
    '--cwd',
    tenant!,
    '--',
    // The login shell gives Claude Code the environment of a terminal that the user opens.
    '/bin/zsh',
    '-lc',
    script,
    claude,
    prompt,
    ...(isFresh ? [startOf(id, h)] : []),
  ]);
  const answer = parseAnswer(code === 0 ? stdout : stderr);
  if (code === 0 && typeof answer?.address === 'string') {
    return { address: answer.address };
  }
  const error = isRecord(answer?.error) ? answer.error : {};
  // When the name is that of this desk's own EA, the look after this start finds it by its label.
  if (error.kind === 'name_taken') {
    return {
      error: `another terminal in Herdr has the name ${name}. Close it in Herdr on your Mac, then try again.`,
      isUnclear: true,
    };
  }
  if (code === null) {
    return { error: 'Herdr did not answer in time.', isUnclear: true };
  }
  const reason: unknown = error.message ?? 'it gave no reason';
  return { error: `Herdr refused: ${String(reason)}.`, isUnclear: code === 0 };
});
