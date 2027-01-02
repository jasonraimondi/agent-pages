import type { ServerResponse } from 'node:http';
import { MODES } from '../../ea/conversation.ts';
import type { Submission } from '../answers/submission.ts';
import { answersOf, type Round } from '../rounds/round.ts';
import { type Counts, featureOf, type Use } from './features.ts';

type Detail = Pick<Use, 'mode' | 'counts'>;

const underway = new WeakMap<ServerResponse, Detail>();

/** Gives `record` the use of a feature once its answer is finished, so that no answer waits. A redirect leads to the page that counts. */
export function countUse(
  res: ServerResponse,
  method: string | undefined,
  path: string,
  record: (use: Use) => void,
): void {
  const feature = featureOf(method ?? '', path);
  if (!feature) return;
  const at = Date.now();
  const began = performance.now();
  underway.set(res, {});
  res.once('finish', () => {
    const detail = underway.get(res);
    const { statusCode: status } = res;
    if (!detail || (status >= 300 && status < 400)) return;
    const outcome = status < 400 ? 'ok' : status < 500 ? 'refused' : 'failed';
    record({ feature, outcome, ms: Math.round(performance.now() - began), at, ...detail });
  });
}

const add = (res: ServerResponse, detail: Detail) => {
  if (underway.has(res)) underway.set(res, detail);
};

export const noteMode = (res: ServerResponse, body: Record<string, unknown>): void => {
  const mode = MODES.find((m) => m === body.mode);
  if (mode) add(res, { mode });
};

/** The page saves the reason of a veto by itself while the user types, and only the press is a use. */
export const noteVeto = (res: ServerResponse, before: Round, after: Round | null): void => {
  const vetoed = (round: Round) => answersOf(round).vetoes.length;
  if (!after || vetoed(after) === vetoed(before)) underway.delete(res);
};

type Sent = { escalated?: boolean; unclear?: boolean; attachments?: readonly unknown[] };

const countsOf = (sent: Sent[], vetoes: number, others = 0): Counts => ({
  answered: sent.filter(({ unclear }) => !unclear).length,
  escalated: sent.filter(({ escalated }) => escalated).length,
  unclear: sent.filter(({ unclear }) => unclear).length,
  vetoes,
  attachments: sent.reduce((sum, { attachments = [] }) => sum + attachments.length, others),
});

export const noteSubmission = (
  res: ServerResponse,
  { workstreams, attachments = [] }: Submission,
): void => {
  const sent = workstreams.flatMap((ws): Sent[] => [...ws.answers, ...ws.concerns, ...ws.actions]);
  const vetoes = workstreams.reduce((sum, ws) => sum + (ws.vetoes?.length ?? 0), 0);
  add(res, { counts: countsOf(sent, vetoes, attachments.length) });
};

export const noteRound = (res: ServerResponse, round: Round): void => {
  const { answers, vetoes } = answersOf(round);
  add(res, {
    counts: countsOf(
      answers.filter(({ skipped }) => !skipped),
      vetoes.length,
    ),
  });
};
