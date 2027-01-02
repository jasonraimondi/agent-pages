import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { questions, startPages } from './page-harness.ts';

/** Sends the address as it is written. `fetch` would take the dots out of it first. */
const raw = (root: string, path: string, method = 'GET') => new Promise<{ status: number; text: string }>((done, fail) => {
  const { hostname, port, pathname } = new URL(root);
  request({ hostname, port, method, path: pathname + path }, async (res) => done({ status: res.statusCode!, text: (await res.toArray()).join('') }))
    .on('error', fail).end();
});

test('the notebook is read through its two lists and its notes, and nothing beside it is', async (t) => {
  const pages = await startPages(t);
  const grill = await pages.round('grill', questions('a'));
  const root = new URL('.', grill).href;
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(pages.notebook, path)), { recursive: true });
    writeFileSync(join(pages.notebook, path), text);
  };
  write('topics/pots/pots.md', 'See [[sizes]].');
  write('topics/pots/sizes.md', '<script>alert(1)</script>');
  write('.git/config.md', 'PRIVATE');
  write('../outside.md', 'PRIVATE');
  write('_bulk/run/a.md', 'PRIVATE');
  write('_bulk/run/pot.png', 'PRIVATE');
  symlinkSync(join(pages.notebook, '_bulk'), join(pages.notebook, 'raw'));
  symlinkSync(pages.folder('outside.md'), join(pages.notebook, 'link.md'));

  const json = async (path: string) => JSON.parse((await raw(root, `notebook/api/${path}`)).text);
  assert.deepEqual(await json('folder?path=topics/pots&sort=Name'), {
    root: pages.notebook, total: 2,
    rows: ['pots.md', 'sizes.md'].map((name) => ({ path: `topics/pots/${name}`, name, isFolder: false, canOpen: true })),
  });
  assert.deepEqual((await json('files?sort=Name&notes&hours=1')).rows.map(({ path }: { path: string }) => path), ['topics/pots/pots.md', 'topics/pots/sizes.md']);
  assert.deepEqual(await json('note?path=topics%2Fpots%2Fpots.md'), {
    root: pages.notebook, path: 'topics/pots/pots.md', text: 'See [[sizes]].', isCut: false, links: { wiki: { sizes: 'topics/pots/sizes.md' }, files: {} },
  });

  assert.deepEqual((await json('folder?path=&sort=Name')).rows.map(({ name }: { name: string }) => name), ['topics']);

  const gone = await raw(root, 'notebook/api/note?path=nowhere.md');
  for (const folder of ['_bulk', '_BULK', '%5Fbulk', '%5fBULK', '_bul%E2%84%AA', '%255Fbulk', './_bulk', 'topics/../_bulk', 'topics/%2e%2e/_bulk', 'raw']) {
    for (const path of [`folder?path=${folder}`, `folder?path=${folder}/run`, `note?path=${folder}/run/a.md`, `note?path=${folder}/run/pot.png`, `note?path=${folder}/nowhere.md`])
      assert.deepEqual(await raw(root, `notebook/api/${path}`), gone, path);
  }

  const out = encodeURIComponent(pages.folder('outside.md'));
  for (const path of [
    'note?path=../outside.md', 'note?path=%2e%2e%2foutside.md', 'note?path=%252e%252e%252foutside.md', 'note?path=topics/..%2f..%2foutside.md', `note?path=${out}`, `note?path=%2F${out}`,
    'note?path=link.md', 'note?path=.git/config.md', 'note?path=topics/../.git/config.md', 'note?path=a%00.md', 'note', 'folder?path=..', 'folder?path=%2e%2e', 'folder?path=/', 'folder?path=.git',
    '../../outside.md', '%2e%2e/%2e%2e/outside.md', 'note/../../../outside.md',
  ]) {
    const { status, text } = await raw(root, `notebook/api/${path}`);
    // The web framework refuses dots in the address itself with a 400.
    assert.equal(status, path.includes('../../') || path.includes('%2e%2e/%2e') ? status : 404, path);
    assert.ok(status >= 400, path);
    assert.doesNotMatch(text, /PRIVATE/);
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.equal((await raw(root, 'notebook/api/note?path=topics/pots/pots.md', method)).status, 404, method);
  assert.equal((await raw(`${new URL(root).origin}/`, 'notebook/api/note?path=topics/pots/pots.md')).status, 404, 'without the token');
});

test('without an absolute path of a notebook there is no tab, and every route answers as for nothing', async (t) => {
  for (const notebook of ['', '.', '/nowhere/notebook']) {
    const pages = await startPages(t, { AI_NOTEBOOK_PATH: notebook });
    const root = new URL('.', await pages.round('grill', questions('a')));
    const names = (await (await fetch(new URL('api/pages', root))).json()).map(({ name }: { name: string }) => name);
    assert.deepEqual(names, ['Grills', 'Later'], notebook);
    for (const path of ['', 'api/files', 'api/folder', 'api/folder?path=tests', 'api/note?path=README.md']) {
      const res = await fetch(new URL(`notebook/${path}`, root));
      assert.deepEqual([res.status, await res.text()], [404, 'not found'], `${notebook} ${path}`);
    }
  }
});
