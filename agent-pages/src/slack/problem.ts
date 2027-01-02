import * as Data from 'effect/Data';
import { z } from 'zod';
import { type Answer, ANSWERS, type Method } from './methods.ts';
import type { Reply } from './slack.ts';

const SCOPES = `
  search:read.public search:read.private search:read.im search:read.mpim
  channels:history groups:history im:history mpim:history users:read usergroups:read
`
  .trim()
  .split(/\s+/);
const MIN_PAUSE_MS = 1_000;
const DEFAULT_PAUSE_MS = 60_000;
const MAX_PAUSE_MS = 24 * 60 * 60_000;
const PLAIN_ERROR = /^[a-z_]{1,80}$/;

type NamedKind =
  | 'expires'
  | 'wrongKind'
  | 'refused'
  | 'denied'
  | 'noSearch'
  | 'twoFactor'
  | 'moving'
  | 'down';
/**
 * Why the key does not work. `unreadable` is a program that gave no key in time, `wrongKind` no user token, `refused` a key
 * that Slack does not take, `denied` an app that the workspace does not let in, `noSearch` a workspace that does not allow
 * the search, `twoFactor` an account that has to set that up first, `moving` a workspace on its way into an organization,
 * `down` a fault of Slack itself, `unknown` any other error, with its name if that is a plain one, and `silent` no answer
 * in a known form.
 */
export type Problem =
  | { kind: 'silent' | NamedKind }
  | { kind: 'unknown'; error: string | null }
  | { kind: 'unreadable'; field: string }
  | { kind: 'scopes'; missing: string[] }
  | { kind: 'paused'; until: number };

/** What came of a check. */
export type Outcome = Problem | { kind: 'works'; user: string; team: string; readAt: number };

export class KeyFault extends Data.TaggedError('KeyFault')<{ problem: Problem }> {
  override get message() {
    return this.problem.kind;
  }
}

/** Whether the next check asks about the same key. The user can put another one in the place of a key that does not work, and it is read only while none is in memory. */
export const KEEPS_KEY: Record<Outcome['kind'], boolean> = {
  works: true,
  silent: true,
  down: true,
  paused: true,
  unreadable: false,
  expires: false,
  wrongKind: false,
  refused: false,
  denied: false,
  noSearch: false,
  twoFactor: false,
  moving: false,
  scopes: false,
  unknown: false,
};

/** What is wrong with a key by its looks alone, so that it never reaches Slack. */
export function problemOfKey(key: string, field: string): Problem | null {
  if (!key) return { kind: 'unreadable', field };
  if (/^xoxe[.-]/.test(key)) return { kind: 'expires' };
  return /^xoxp-[\x21-\x7e]+$/.test(key) ? null : { kind: 'wrongKind' };
}

const KINDS: Record<string, NamedKind> = {
  token_expired: 'expires',
  not_allowed_token_type: 'wrongKind',
  invalid_auth: 'refused',
  not_authed: 'refused',
  token_revoked: 'refused',
  account_inactive: 'refused',
  access_denied: 'denied',
  team_access_not_granted: 'denied',
  enterprise_is_restricted: 'denied',
  accesslimited: 'denied',
  no_permission: 'denied',
  ekm_access_denied: 'denied',
  restricted_action: 'denied',
  assistant_search_context_disabled: 'noSearch',
  feature_not_enabled: 'noSearch',
  two_factor_setup_required: 'twoFactor',
  org_login_required: 'moving',
  team_added_to_org: 'moving',
  internal_error: 'down',
  fatal_error: 'down',
  service_unavailable: 'down',
};

const Envelope = z.discriminatedUnion('ok', [
  z.looseObject({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);

function pauseOf(res: Response): number {
  const seconds = Number(res.headers.get('retry-after') ?? NaN);
  return Number.isFinite(seconds)
    ? Math.min(Math.max(seconds * 1000, MIN_PAUSE_MS), MAX_PAUSE_MS)
    : DEFAULT_PAUSE_MS;
}

/** The scopes that the key lacks, or null when Slack does not say which it has. */
function missingIn(res: Response): string[] | null {
  const scopes = res.headers
    .get('x-oauth-scopes')
    ?.split(',')
    .map((scope) => scope.trim());
  return scopes ? SCOPES.filter((scope) => !scopes.includes(scope)) : null;
}

/** What Slack answered, or why there is nothing to take from it, for an answer that came at `now`. */
export function answerIn<M extends Method>(
  method: M,
  { res, body }: Reply,
  now: number,
): { answer: Answer<M>; problem?: undefined } | { problem: Problem } {
  const { data: envelope } = Envelope.safeParse(body);
  const error = envelope?.ok === false ? envelope.error : null;
  if (res.status === 429 || error === 'ratelimited' || error === 'rate_limited') {
    return { problem: { kind: 'paused', until: now + pauseOf(res) } };
  }
  if (error !== null && Object.hasOwn(KINDS, error)) return { problem: { kind: KINDS[error] } };
  const isOk = res.ok && envelope?.ok;
  const missing = missingIn(res);
  if (missing?.length && (isOk || error === 'missing_scope')) {
    return { problem: { kind: 'scopes', missing } };
  }
  if (error !== null) {
    return { problem: { kind: 'unknown', error: PLAIN_ERROR.test(error) ? error : null } };
  }
  const { data } = ANSWERS[method].safeParse(body);
  // Only the check of the key has to know the scopes.
  const isKnown = isOk && data && (missing || method !== 'auth.test');
  return isKnown ? { answer: data as Answer<M> } : { problem: { kind: 'silent' } };
}
