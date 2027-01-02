import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as FetchHttpClient from 'effect/http/FetchHttpClient';
import * as HttpBody from 'effect/http/HttpBody';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as OtlpExporter from 'effect/observability/OtlpExporter';
import type { LogRecord, LogsData } from 'effect/observability/OtlpLogger';
import { entriesToAttributes } from 'effect/observability/OtlpResource';
import * as Scope from 'effect/Scope';
import type { Use } from './features.ts';

const ANSWER_MS = 5_000;

/** What came back. `lost` is from a store that did not keep every record, `foreign` from no store, and `silent` no answer. */
export type Answer =
  | { kind: 'sent' | 'lost' | 'foreign' | 'refused' | 'moved' | 'silent' }
  | { kind: 'failed'; status: number };

/** OpenObserve answers 200 also when it drops records, and so does a login page in front of it. Only the body tells. */
function answerIn(body: string): Answer {
  try {
    const { partialSuccess } = JSON.parse(body);
    return { kind: Number(partialSuccess?.rejectedLogRecords ?? 0) > 0 ? 'lost' : 'sent' };
  } catch {
    return { kind: 'foreign' };
  }
}

function answerOf({ ok, status }: Response, body: string): Answer {
  if (ok) return answerIn(body);
  if (status === 401 || status === 403) return { kind: 'refused' };
  return status >= 300 && status < 400 ? { kind: 'moved' } : { kind: 'failed', status };
}

/** Ends also an answer that stops halfway, which a limit on the wait for its first byte would not. */
const boundedFetch =
  (ended: AbortSignal, onAnswer: (answer: Answer) => void): typeof fetch =>
  async (input, init) => {
    const signals = [ended, AbortSignal.timeout(ANSWER_MS), ...(init?.signal ? [init.signal] : [])];
    const tell = (answer: Answer) => {
      if (!ended.aborted) onAnswer(answer);
    };
    try {
      const signal = AbortSignal.any(signals);
      const res = await fetch(input, { ...init, redirect: 'manual', signal });
      const body = await res.text();
      tell(answerOf(res, body));
      // Without the other headers, because a long `Retry-After` would stop the sending for as long.
      return new Response(body || null, { status: res.status });
    } catch (err) {
      tell({ kind: 'silent' });
      throw err;
    }
  };

/** Names each field by itself, so that one that a caller adds to a use does not go out. */
function recordOf({ feature, outcome, ms, at, mode, counts }: Use): LogRecord {
  const time = `${at}000000`;
  const fields = {
    outcome,
    ms,
    ...(mode && { mode }),
    ...(counts && {
      answered: counts.answered,
      escalated: counts.escalated,
      unclear: counts.unclear,
      vetoes: counts.vetoes,
      attachments: counts.attachments,
    }),
  };
  return {
    timeUnixNano: time,
    observedTimeUnixNano: time,
    body: { stringValue: feature },
    attributes: entriesToAttributes(Object.entries(fields)),
    droppedAttributesCount: 0,
  };
}

// The logger of Effect would add what `OTEL_RESOURCE_ATTRIBUTES` holds, so the request is made here.
const requestOf = (uses: Use[]): LogsData => ({
  resourceLogs: [
    {
      resource: {
        attributes: entriesToAttributes([['service.name', 'agent-pages']]),
        droppedAttributesCount: 0,
      },
      scopeLogs: [{ scope: { name: 'agent-pages' }, logRecords: uses.map(recordOf) }],
    },
  ],
});

type Options = {
  everyMs?: number;
  headers?: Record<string, string>;
  onAnswer?: (answer: Answer) => void;
};

/**
 * Sends each use that `push` gets to the store at `url`, every `everyMs`. What the store does not take is lost, and so is
 * what waits at `end`.
 */
export function sendUses(
  url: string,
  { everyMs = 5_000, headers, onAnswer = () => {} }: Options = {},
): { push: (use: Use) => void; end: () => void } {
  const ended = new AbortController();
  const scope = Scope.makeUnsafe();
  const { push } = OtlpExporter.make({
    url,
    headers,
    label: 'agent-pages',
    exportInterval: everyMs,
    maxBatchSize: 1_000,
    concurrency: 1,
    body: (uses: Use[]) => [
      HttpBody.text(JSON.stringify(requestOf(uses)), 'application/json'),
      Effect.void,
    ],
    shutdownTimeout: 0,
  }).pipe(
    Effect.provide(Layer.merge(FetchHttpClient.layer, OtlpExporter.layerFlusher)),
    Effect.provideService(FetchHttpClient.Fetch, boundedFetch(ended.signal, onAnswer)),
    // The messages of the exporter hold the address of the store.
    Effect.provideService(Logger.CurrentLoggers, new Set()),
    Effect.provideService(Scope.Scope, scope),
    Effect.runSync,
  );
  return {
    push,
    end() {
      // First, because closing the scope still begins a request with what waits.
      ended.abort();
      Effect.runFork(Scope.close(scope, Exit.void));
    },
  };
}
