import { adoptSessions } from './grill/server.mts';
import { pages } from './page-list.mts';
import { serve } from './server.mts';

// The client asks this way whether the code loads, before it stops the server that runs.
if (process.argv[2] === '--check') process.exit();

adoptSessions();
await serve(pages);
