// The page where the user reads his notebook, the same from each repository. It only reads.
import { Hono } from 'hono';
import { sendAsset, sendJson } from '../http.ts';
import type { Page } from '../server.ts';
import { mounted, notFound, type PageEnv, refuseHead, sent } from '../src/http/routes.ts';
import { type Filter, Vault } from '../src/notebook/vault.ts';
import { builtPage } from '../store.ts';

const vault = new Vault(process.env.AI_NOTEBOOK_PATH ?? '');

const filterOf = (query: URLSearchParams): Filter => ({
  sort: query.get('sort') === 'Name' ? 'Name' : 'Updated',
  onlyNotes: query.has('notes'),
  hours: Number(query.get('hours')) || 0,
});

const routes = new Hono<PageEnv>()
  .use((c, next) => (vault.exists() ? next() : notFound(c)))
  .get('/', refuseHead, sent(({ res }) => sendAsset(res, 'html', builtPage('notebook/index.html'))))
  .get('/api/files', refuseHead, sent(async ({ res, query }) => sendJson(res, { root: vault.root, ...await vault.flat(filterOf(query)) })))
  .get('/api/folder', refuseHead, sent(async ({ res, query }) => sendJson(res, { root: vault.root, ...await vault.folder(query.get('path') ?? '', filterOf(query)) })))
  .get('/api/note', refuseHead, sent(async ({ res, query }) => sendJson(res, { root: vault.root, ...await vault.note(query.get('path') ?? '') })));

export const notebookPage: Page = {
  name: 'Notebook',
  mount: 'notebook/',
  opensNoTenant: true,
  localOnly: [],
  waiting: () => (vault.exists() ? 0 : null),
  aside: () => 0,
  isIcon: true,
  ...mounted(routes),
};
