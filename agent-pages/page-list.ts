import { eaPage } from './ea/server.ts';
import { grillPage } from './grill/server.ts';
import { laterPage } from './later/server.ts';
import { notebookPage } from './notebook/server.ts';
import type { Page } from './server.ts';
import { slackPage } from './slack/server.ts';

/** Every page of the server. The grill page is mounted at the root, so it takes whatever no page before it does. */
export const pages: Page[] = [eaPage, slackPage, laterPage, notebookPage, grillPage];
