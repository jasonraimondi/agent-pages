import type { Mode } from '../../ea/conversation.ts';

/** Each request that counts as a use. A route that is missing here has to be named in `NOT_COUNTED` of the routes test. */
const COUNTED = {
  'GET ea/:id/': 'page.brief',
  'GET ': 'page.grill',
  'GET slack/': 'page.slack',
  'GET later/': 'page.later',
  'GET notebook/': 'page.notebook',
  'GET settings': 'page.settings',
  'POST ea/:id/api/submit': 'brief.submit',
  'POST ea/:id/api/message': 'brief.message',
  'POST ea/:id/api/star': 'brief.star',
  'POST ea/:id/api/later': 'brief.later',
  'POST ea/:id/api/parallel': 'brief.parallel',
  'POST ea/:id/api/attach': 'brief.attach',
  'GET ea/:id/api/past': 'brief.past',
  'POST ea/:id/api/close-ticket': 'brief.close_ticket',
  'POST ea/:id/api/unlink': 'brief.unlink',
  'POST ea/:id/api/start': 'ea.start',
  'POST ea/:id/api/close-old': 'ea.close_old',
  'POST ea/:id/api/focus': 'ea.focus',
  'POST api/submit': 'grill.submit',
  'POST api/abort': 'grill.abort',
  'POST api/veto': 'grill.veto',
  'POST api/attach': 'grill.attach',
  'POST api/move': 'grill.move',
  'POST api/focus': 'grill.focus',
  'POST api/dismiss': 'grill.dismiss',
  'POST slack/api/check': 'slack.check',
  'POST slack/api/start': 'slack.start',
  'POST api/attention/focus': 'blocked.focus',
  'POST api/tenants/order': 'repositories.reorder',
  'POST api/telemetry': 'counting.on',
  'POST api/uses/viewer.open': 'viewer.open',
  'POST api/uses/brief.next': 'brief.next',
} as const;

/** What no other request shows, so the page tells it, each at an address of its own. */
export const IN_BROWSER = ['viewer.open', 'brief.next'] as const;

export type Feature = (typeof COUNTED)[keyof typeof COUNTED];
export type Counts = Record<
  'answered' | 'escalated' | 'unclear' | 'vetoes' | 'attachments',
  number
>;
/** One use of a feature. Nothing that the user or an agent wrote has a place in it. */
export type Use = {
  feature: Feature;
  outcome: 'ok' | 'refused' | 'failed';
  ms: number;
  at: number;
  mode?: Mode;
  counts?: Counts;
};

const features = new Map<string, Feature>(Object.entries(COUNTED));

/** The feature that a request uses. `path` is below the token and the tenant, and `api` is the one name there that is no desk. */
export const featureOf = (method: string, path: string): Feature | undefined =>
  features.get(`${method} ${path.replace(/^ea\/(?!api\/)[^/]+\//, 'ea/:id/')}`);
