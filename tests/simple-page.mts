// Serves a page that fills in nothing about desks and tenants, and answers with Hono alone.
import { Hono } from 'hono';
import { grillPage } from '../agent-pages/grill/server.mts';
import { type Page, serve } from '../agent-pages/server.mts';
import { mounted, type PageEnv } from '../agent-pages/src/http/routes.mts';

const routes = new Hono<PageEnv>()
  .get('/', (c) => c.html('<h1>Simple</h1>'))
  .get('/api/words', (c) => c.json({ tenant: c.env.tenant, asked: c.req.query('asked') }))
  .post('/api/words', async (c) => c.json(await c.req.json(), 201))
  .post('/api/read', (c) => c.text('a file of this machine'))
  .get('/api/fault', () => { throw new Error('it broke'); });

const simplePage: Page = { name: 'Simple', mount: 'simple/', opensNoTenant: true, localOnly: ['api/read'], waiting: () => 0, ...mounted(routes) };

await serve([simplePage, grillPage]);
