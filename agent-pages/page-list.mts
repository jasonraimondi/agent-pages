import { eaPage } from './ea/server.mts';
import { grillPage } from './grill/server.mts';
import { laterPage } from './later/server.mts';
import type { Page } from './server.mts';
import { slackPage } from './slack/server.mts';

/** Every page of the server. The grill page is mounted at the root, so it takes whatever no page before it does. */
export const pages: Page[] = [eaPage, slackPage, laterPage, grillPage];
