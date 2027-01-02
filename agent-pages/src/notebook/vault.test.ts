import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, assert, beforeEach, test, vi } from 'vite-plus/test';
import { type Filter, Vault } from './vault.ts';

const ALL: Filter = { sort: 'Name', onlyNotes: false, hours: 0 };
const NOTES: Filter = { ...ALL, onlyNotes: true };
const POT = 'topics/pots/2026-03-02-0900-plan-pot-sizes.md';

let scratch: string;
let root: string;
let vault: Vault;

function write(path: string, text = 'words', day = 1) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  const at = new Date(Date.UTC(2026, 0, day));
  utimesSync(file, at, at);
}
const refusal = (answer: Promise<unknown>) =>
  answer.then(
    () => 'answered',
    (err: { status?: number }) => err.status,
  );
const names = async (path: string, filter = ALL) =>
  (await vault.folder(path, filter)).rows.map(({ name }) => name);
const paths = async (filter: Filter) => (await vault.flat(filter)).rows.map(({ path }) => path);

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'vault-')));
  root = join(scratch, 'vault');
  mkdirSync(root);
  vault = new Vault(root);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(scratch, { recursive: true, force: true });
});

test('a path that leaves the notebook is refused, in each way to write it', async () => {
  write('a.md');
  writeFileSync(join(scratch, 'outside.md'), 'private');
  mkdirSync(join(scratch, 'vault-two'));
  writeFileSync(join(scratch, 'vault-two', 'b.md'), 'private');
  for (const path of [
    '../outside.md',
    'topics/../../outside.md',
    '../vault-two/b.md',
    join(scratch, 'outside.md'),
    `/${join(root, 'a.md')}`,
    '%2e%2e/outside.md',
    '..%2foutside.md',
    '..\\outside.md',
    './a.md',
    'a.md\0',
  ])
    assert.equal(await refusal(vault.note(path)), 404, path);
  for (const path of ['..', '.', '/', scratch, '../vault-two'])
    assert.equal(await refusal(vault.folder(path, ALL)), 404, path);
  assert.equal((await vault.note('a.md')).text, 'words');
});

test('a link of the file system is followed only to what the notebook shows', async () => {
  write('notes/a.md');
  write('.secret/key.md');
  write('notes/prod.env');
  writeFileSync(join(scratch, 'outside.md'), 'private');
  mkdirSync(join(scratch, 'others'));
  writeFileSync(join(scratch, 'others', 'b.md'), 'private');
  for (const [name, target] of Object.entries({
    'file.md': join(scratch, 'outside.md'),
    folder: join(scratch, 'others'),
    'hidden.md': join(root, '.secret/key.md'),
    'env.md': join(root, 'notes/prod.env'),
    'same.md': join(root, 'notes/a.md'),
    'gone.md': join(root, 'nowhere.md'),
  }))
    symlinkSync(target, join(root, name));
  assert.deepEqual(
    (await vault.folder('', ALL)).rows.map(({ name, canOpen }) => [name, canOpen]),
    [
      ['notes', true],
      ['env.md', false],
      ['same.md', true],
    ],
  );
  for (const path of ['file.md', 'folder/b.md', 'hidden.md', 'gone.md'])
    assert.equal(await refusal(vault.note(path)), 404, path);
  assert.equal(await refusal(vault.folder('folder', ALL)), 404);
  assert.equal(await refusal(vault.note('env.md')), 415);
  assert.equal((await vault.note('same.md')).text, 'words');
});

test('hidden files are neither listed nor read, nor what is in a hidden folder', async () => {
  for (const path of ['.git/config.md', '.obsidian/app.json', 'topics/.draft.md', 'topics/a.md'])
    write(path);
  assert.deepEqual(await names(''), ['topics']);
  assert.deepEqual(await names('topics'), ['a.md']);
  assert.deepEqual(await paths(ALL), ['topics/a.md']);
  for (const path of ['.git/config.md', '.obsidian/app.json', 'topics/.draft.md'])
    assert.equal(await refusal(vault.note(path)), 404, path);
  assert.equal(await refusal(vault.folder('.git', ALL)), 404);
});

test('only text of a known type and a modest size is read', async () => {
  write('a.md', 'x'.repeat(400_001));
  write('big.log', 'x'.repeat(2 * 1024 * 1024 + 1));
  write('binary.txt', 'a\0b');
  for (const name of ['key.pem', 'prod.env', 'picture.png', 'Makefile']) write(name);
  for (const path of ['big.log', 'binary.txt', 'key.pem', 'prod.env', 'picture.png', 'Makefile'])
    assert.equal(await refusal(vault.note(path)), 415, path);
  const { text, isCut } = await vault.note('a.md');
  assert.deepEqual([text.length, isCut], [400_000, true]);
});

test('a folder has its folders first, then what has a date, newest first, then other files', async () => {
  for (const name of [
    'b.md',
    'a.md',
    '2026-01-01-0900-x.md',
    '2026-02-01-0900-y.md',
    'z/a.md',
    '2026-01-15/a.md',
  ])
    write(`topics/${name}`);
  assert.deepEqual(await names('topics'), [
    'z',
    '2026-02-01-0900-y.md',
    '2026-01-15',
    '2026-01-01-0900-x.md',
    'a.md',
    'b.md',
  ]);
});

test('the order by update gives a folder the newest edit below it', async () => {
  write('old/a.md', 'x', 2);
  write('new/deep/b.md', 'x', 9);
  write('new/c.md', 'x', 1);
  write('d.md', 'x', 5);
  const updated: Filter = { ...ALL, sort: 'Updated' };
  assert.deepEqual(await names('', updated), ['new', 'd.md', 'old']);
  assert.deepEqual(await paths(updated), ['new/deep/b.md', 'd.md', 'old/a.md', 'new/c.md']);
});

test('the list leaves out other files and older ones, and the folders that then hold nothing', async () => {
  write('notes/a.md');
  write('data/a.json');
  write('_bulk/run/a.md');
  assert.deepEqual(await names('', NOTES), ['notes']);
  assert.deepEqual(await names(''), ['_bulk', 'data', 'notes']);
  assert.deepEqual(await names('_bulk/run'), ['a.md']);
  assert.deepEqual(await paths(ALL), ['data/a.json', 'notes/a.md'], 'raw files are not indexed');
  writeFileSync(join(root, 'new.md'), 'words');
  const fresh = new Vault(root);
  const recent = async () => (await fresh.flat({ ...ALL, hours: 1 })).rows.map((row) => row.path);
  assert.include(await recent(), 'new.md');
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 3_600_000 });
  assert.deepEqual(await recent(), []);
});

test('a large folder is cut, and says how much it holds', async () => {
  for (let i = 0; i < 501; i++) write(`many/${i}.md`);
  for (const { rows, total } of [await vault.folder('many', ALL), await vault.flat(ALL)])
    assert.deepEqual([rows.length, total], [500, 501]);
});

test('a link finds its note by name, from its folder, or from the top of the notebook', async () => {
  const bulk = '_bulk/pots/2026-03-02-0900-photos';
  write(POT);
  write('topics/shop/shop.md');
  write('topics/shop/a b.md');
  write('inbox/twice.md');
  write('topics/shop/twice.md');
  write('archive/topics/twice.md');
  write(`${bulk}/list.txt`);
  writeFileSync(join(scratch, 'outside.md'), 'private');
  const stem = '2026-03-02-0900-plan-pot-sizes';
  write(
    'topics/shop/notes/from.md',
    `[[${stem}]] [[${stem}|sizes]] [[ ${stem}#Cost ]] | [[Shop\\|x]] | [[twice]] [[nothing]] [[topics/shop/shop]] [[.hidden]]
    [a](../shop.md#top) [b](../a%20b.md) [c](${POT}) [d](../../../../outside.md) [e](gone.md) [f](https://shop.example/a)
    \`${POT}\` \`${bulk}/\` \`${bulk}/list.txt\` \`${bulk}/gone.txt\` \`src/shop.ts\` \`${root}/${POT}\` \`shop.md\` \`topics/shop\``,
  );
  const { links } = await vault.note('topics/shop/notes/from.md');
  assert.deepEqual(
    { ...links.wiki },
    {
      [stem]: POT,
      Shop: 'topics/shop/shop.md',
      twice: 'inbox/twice.md',
      'topics/shop/shop': 'topics/shop/shop.md',
    },
  );
  assert.deepEqual(
    { ...links.files },
    {
      '../shop.md': 'topics/shop/shop.md',
      '../a%20b.md': 'topics/shop/a b.md',
      [POT]: POT,
      [`${root}/${POT}`]: POT,
      'topics/shop': 'topics/shop/',
      [`${bulk}/`]: `${bulk}/`,
      [`${bulk}/list.txt`]: `${bulk}/list.txt`,
    },
  );
  write('topics/shop/near.md', '[[twice]]');
  assert.equal((await vault.note('topics/shop/near.md')).links.wiki.twice, 'topics/shop/twice.md');
});

test('a path that starts in the home folder leads into the notebook there', async () => {
  vi.stubEnv('HOME', scratch);
  write('b.md');
  write('a.md', '`~/vault/b.md` `~/other/b.md`');
  assert.deepEqual({ ...(await vault.note('a.md')).links.files }, { '~/vault/b.md': 'b.md' });
});

test('the files are looked through once in 10 seconds', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  write('a.md');
  assert.deepEqual(await paths(ALL), ['a.md']);
  write('b.md');
  vi.advanceTimersByTime(9_000);
  assert.deepEqual(await paths(ALL), ['a.md']);
  vi.advanceTimersByTime(2_000);
  assert.deepEqual(await paths(ALL), ['a.md', 'b.md']);
});

test('a notebook that is not there or not named does not exist', () => {
  assert.deepEqual(
    [vault.exists(), new Vault('').exists(), new Vault(join(root, 'no')).exists()],
    [true, false, false],
  );
});
