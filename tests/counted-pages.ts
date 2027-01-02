// Serves the real pages and sends each use of a feature to the store that the test names.
import { pages } from '../agent-pages/page-list.ts';
import { serve } from '../agent-pages/server.ts';
import { sendUses } from '../agent-pages/src/telemetry/sending.ts';

await serve(pages, sendUses(process.env.STORE_OF_THE_TEST!, 100));
