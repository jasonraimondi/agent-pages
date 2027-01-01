import { requireInstalled } from './installed.ts';
import { adoptSessions } from './grill/server.ts';
import { pages } from './page-list.ts';
import { serve } from './server.ts';

// The client asks this way whether the code loads, before it stops the server that runs.
if (process.argv[2] === '--check') {
  requireInstalled();
  process.exit();
}

adoptSessions();
await serve(pages);
