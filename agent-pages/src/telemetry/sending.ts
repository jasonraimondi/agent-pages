import * as Effect from 'effect/Effect';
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

/** Ends also an answer that stops halfway, which a limit on the wait for its first byte would not. */
const boundedFetch: typeof fetch = (input, init) => {
  const late = AbortSignal.timeout(ANSWER_MS);
  const signal = init?.signal ? AbortSignal.any([init.signal, late]) : late;
  return fetch(input, { ...init, redirect: 'manual', signal });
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

/** Gives what sends each use to the store at `url`, every `everyMs`. What the store does not take is lost. */
export function sendUses(url: string, everyMs = 5_000): (use: Use) => void {
  const { push } = OtlpExporter.make({
    url,
    headers: undefined,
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
    Effect.provideService(FetchHttpClient.Fetch, boundedFetch),
    // The messages of the exporter hold the address of the store.
    Effect.provideService(Logger.CurrentLoggers, new Set()),
    Effect.provideService(Scope.Scope, Scope.makeUnsafe()),
    Effect.runSync,
  );
  return push;
}
