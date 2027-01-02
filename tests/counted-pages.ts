// Serves the real pages, and sends the uses of a test without the usual wait.
import { pages } from '../agent-pages/page-list.ts';
import { serve } from '../agent-pages/server.ts';
import { Telemetry } from '../agent-pages/src/telemetry/telemetry.ts';

await serve(pages, new Telemetry({ everyMs: 100, readAgainMs: Number(process.env.READ_AGAIN_MS ?? 600_000) }));
