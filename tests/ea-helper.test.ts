import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { readHandover, settle, writeHandover } from '../agent-pages/ea/handover.ts';
import { dirId } from '../agent-pages/store.ts';
import { tenantKey, tenantPath } from '../agent-pages/tenant.ts';
import { CONVERSATION, type Does, fakeHelpers, gate, type Program, RESETS } from './fake-helpers.ts';
import { startPages, until, workstream } from './page-harness.ts';
import { addWorktree, makeRepo } from './scratch-repo.ts';

const CLI = join(import.meta.dirname, '..', 'agent-pages', 'src', 'helpers', 'cli.ts');

/** Two desks of the repository `shop`, one of `bakery`, and a home with fake helpers that nobody said yes to. */
function setUp(t: TestContext, does: Partial<Record<Program, Does>> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ea-helper-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const [pagesHome, home, bin, tmp] = ['pages', 'home', 'bin', 'tmp'].map((name) => join(root, name));
  for (const folder of [pagesHome, home, tmp]) mkdirSync(folder);
  const [shop, bakery] = ['shop', 'bakery'].map((name) => makeRepo(join(root, name)));
  const desks: Record<string, object> = {};
  const makeDesk = (name: string, tenant: string) => {
    const dir = join(root, name);
    mkdirSync(join(dir, 'briefs'), { recursive: true });
    writeFileSync(join(dir, 'briefs', '1.json'), JSON.stringify({ title: 'Shop', asOf: '2026-01-02T03:04:05Z', summary: '', workstreams: [] }));
    mkdirSync(join(dir, 'submissions'));
    writeFileSync(join(dir, 'submissions', '4.json'), JSON.stringify({ brief: 1, submission: { submittedAt: '2026-01-02T03:04:05Z', notes: 'Yes', workstreams: [] } }));
    desks[dirId(dir)] = { dir, tenant };
    writeFileSync(join(pagesHome, 'desks.json'), JSON.stringify(desks));
    return dir;
  };
  const [desk, otherDesk, bakeryDesk] = [makeDesk('desk', shop), makeDesk('desk-2', shop), makeDesk('desk-3', bakery)];
  const settings = join(home, '.gemini', 'antigravity-cli', 'settings.json');
  mkdirSync(join(settings, '..'), { recursive: true });
  writeFileSync(settings, JSON.stringify({ permissions: { allow: ['command(ls)'], deny: ['read_file(~/diary)'] } }));
  const fakes = fakeHelpers(bin, does);
  const brief = join(root, 'brief.md');
  writeFileSync(brief, 'How many pages does the shop have?');
  const env = { ...process.env, HOME: home, TMPDIR: tmp, AGENT_PAGES_HOME: pagesHome, PATH: `${bin}:${process.env.PATH}`, HC_TERMINAL_ID: 't1', REX_BLOCK: 'b1', AI_NOTEBOOK_PATH: root, DOTFILES_HOME: '/code/dotfiles', EA_HANDOVER: '', ...fakes.env };
  const start = (args: string[], more: NodeJS.ProcessEnv = {}) => {
    const child = spawn(process.execPath, [CLI, ...args], { env: { ...env, ...more }, cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    t.after(() => child.kill('SIGTERM'));
    const text = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr'] as const) child[name].on('data', (data) => { text[name] += data; });
    const ended = new Promise<{ code: number | null; stdout: string; stderr: string; found: any }>((resolve) =>
      child.once('close', (code) => resolve({ code, ...text, found: text.stdout.startsWith('{') ? JSON.parse(text.stdout) : undefined })));
    return { child, ended, text };
  };
  const helper = (...args: string[]) => start(args).ended;
  const run = (kind: string, ...args: string[]) => helper('run', desk, 'pages', kind, '--cwd', shop, '--brief', brief, ...args);
  const allow = async (...vendors: string[]) => {
    for (const vendor of vendors) assert.equal((await helper('allow', desk, vendor, '--submission', '4')).code, 0);
  };
  const runs = (dir = desk) => (existsSync(join(dir, 'helpers')) ? readdirSync(join(dir, 'helpers')) : []).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(dir, 'helpers', f), 'utf8')));
  return { root, bin, pagesHome, home, tmp, shop, bakery, desk, otherDesk, bakeryDesk, settings, fakes, brief, start, helper, run, allow, runs };
}

test('limits tells what is left of each plan, by its fullest window', async (t) => {
  const { helper } = setUp(t, { claude: { left: 56 }, pi: { left: 100 }, agy: { left: 88, leftOfClaude: 40 } });
  const { code, found } = await helper('limits');
  assert.equal(code, 0);
  assert.deepEqual(found, {
    claude: { left: 56, week: 56, resets: RESETS, running: 0 },
    gpt: { left: 99, week: 100, resets: RESETS, running: 0 },
    gemini: { left: 88, week: 88, resets: RESETS, running: 0 },
    'claude-in-agy': { left: 40, week: 40, resets: RESETS, running: 0 },
  });
});

test('a limit that nobody tells is unknown, an old number counts for nothing, and agy tells its own', async (t) => {
  const { helper, fakes } = setUp(t, { claude: { left: null }, pi: { left: 70, readAgo: 61 }, agy: { left: 88 } });
  const { code, found } = await helper('limits');
  assert.equal(code, 0);
  assert.deepEqual([found.claude.left, found.gpt.left, found.gemini.left], [null, null, 88]);
  for (const plan of [found.claude, found.gpt]) assert.match(plan.why, /OpenUsage/);
  fakes.set({ pi: { left: 70, readAgo: 59 }, agy: { left: null } });
  const later = (await helper('limits')).found;
  assert.deepEqual([later.gpt.left, later.gemini.left], [70, null]);
  assert.match(later.gemini.why, /agy/);
});

type Pick = { family: string; model: string; reason: string; waits?: boolean; others: { family: string; why?: string }[] };
const named = ({ family, model }: Pick) => `${family}:${model}`;

test('without his yes only Claude gets work, and a yes holds for one vendor in one repository', async (t) => {
  const { helper, desk, otherDesk, bakeryDesk } = setUp(t);
  const pick = async (dir: string, ...args: string[]): Promise<Pick> => (await helper('pick', dir, ...args)).found;
  const first = await pick(desk, 'research-code');
  assert.equal(named(first), 'claude:opus:high');
  assert.match(first.others.find(({ family }) => family === 'gemini')!.why!, /no yes .*google.*shop/);

  for (const [args, why] of [
    [['allow', desk, 'openai'], /--submission/],
    [['allow', desk, 'openai', '--submission', '5'], /no submission 5/],
    [['allow', desk, 'openai', '--submission', '../4'], /number/],
    [['allow', desk, 'mistral', '--submission', '4'], /openai, google/],
  ] as const) {
    const { code, stderr } = await helper(...args);
    assert.notEqual(code, 0, args.join(' '));
    assert.match(stderr, why);
  }
  assert.equal(named(await pick(desk, 'research-code')), 'claude:opus:high', 'a refused yes stores nothing');

  assert.equal((await helper('allow', desk, 'openai', '--submission', '4')).code, 0);
  assert.equal(named(await pick(desk, 'research-code')), 'gpt:gpt-6.2-sol:high');
  assert.equal(named(await pick(desk, 'research-web')), 'claude:opus:high', 'it is no yes for google');
  assert.equal(named(await pick(otherDesk, 'research-code')), 'gpt:gpt-6.2-sol:high', 'another desk of the repository has it too');
  assert.equal(named(await pick(bakeryDesk, 'research-code')), 'claude:opus:high');
  assert.equal((await helper('allow', bakeryDesk, 'openai', '--submission', '4')).code, 0);
  assert.equal((await helper('allow', desk, 'google', '--submission', '4')).code, 0);
  assert.equal(named(await pick(desk, 'research-code')), 'gpt:gpt-6.2-sol:high', 'the others stay');
  assert.equal(named(await pick(bakeryDesk, 'research-code')), 'gpt:gpt-6.2-sol:high');
});

test('the table picks by kind of work, and a reviewer comes from another family than the builder', async (t) => {
  const { helper, desk, allow, fakes } = setUp(t);
  await allow('openai', 'google');
  const picks = async (...args: string[]) => named((await helper('pick', desk, ...args)).found);
  assert.deepEqual(await Promise.all([
    picks('build'), picks('build-described'), picks('looks'), picks('research-web'), picks('research-code'), picks('bulk'),
    picks('review', '--built-by', 'gpt'), picks('review', '--built-by', 'claude'),
  ]), [
    'gpt:gpt-6.3-astra:high', 'gpt:gpt-6.2-sol:high', 'gpt:gpt-6.3-astra:high', 'gemini:gemini-4-neon-high', 'gpt:gpt-6.2-sol:high', 'gpt:gpt-6-luna',
    'gemini:gemini-4-neon-high', 'gpt:gpt-6.3-astra:high',
  ]);
  fakes.set({ agy: { left: 9 } });
  const web = (await helper('pick', desk, 'research-web')).found as Pick;
  assert.equal(named(web), 'claude:opus:high');
  assert.deepEqual(web.others.slice(0, 2).map(({ family, why }) => [family, why!.replace(/,.*until.*/, '')]), [
    ['gemini', '9% of its plan is left'], ['gpt', 'GPT runs in Pi, which has no tool for the web yet'],
  ]);
  for (const [args, why] of [[['review'], /--built-by/], [['review', '--built-by', 'gemini'], /gpt, claude/], [['dance'], /build, /]] as const) {
    const { code, stderr } = await helper('pick', desk, ...args);
    assert.equal(code, 64);
    assert.match(stderr, why);
  }
  assert.match((await helper('stop')).stderr, /unknown command stop/, 'the server belongs to the pages');
});

test('under 15 percent the next choice is taken, an unknown limit comes after the known ones, and a used-up plan gets nothing', async (t) => {
  const { helper, desk, allow, fakes } = setUp(t);
  await allow('openai', 'google');
  for (const [claude, codex, agy, leftOfClaude, expected] of [
    [80, 15, 80, 80, 'gpt:gpt-6.2-sol:high'],
    [80, 14, 80, 80, 'gemini:gemini-4-neon-high'],
    [80, null, 80, 80, 'gemini:gemini-4-neon-high'],
    [14, null, 14, 14, 'gpt:gpt-6.2-sol:high'],
    [10, 10, 10, 90, 'claude-in-agy:claude-opus-5-5-high'],
  ] as const) {
    fakes.set({ claude: { left: claude }, pi: { left: codex }, agy: { left: agy, leftOfClaude } });
    const { found, stderr } = await helper('pick', desk, 'research-code');
    assert.equal(found && named(found), expected, `${claude} ${codex} ${agy}: ${stderr}`);
  }
  fakes.set({ pi: { left: null }, claude: { left: 9 }, agy: { left: 9, leftOfClaude: 9 } });
  assert.match((await helper('pick', desk, 'research-code')).found.reason, /not known/);
  fakes.set({ pi: { left: 0 }, claude: { left: 9 }, agy: { left: 9, leftOfClaude: 9 } });
  const { code, stderr } = await helper('pick', desk, 'research-code');
  assert.equal(code, 1);
  assert.match(stderr, /gpt: 0% .*\n.*gemini: 9% /);
});

test('GPT and Claude share the building by what is left for the week, GPT first when about even', async (t) => {
  const { helper, desk, allow, fakes } = setUp(t);
  await allow('openai');
  for (const [claude, codex, expected] of [[60, 55, 'gpt:gpt-6.3-astra:high'], [61, 55, 'claude:opus:high'], [20, 90, 'gpt:gpt-6.3-astra:high']] as const) {
    fakes.set({ claude: { left: claude }, pi: { left: codex } });
    assert.equal(named((await helper('pick', desk, 'build')).found), expected, `${claude} ${codex}`);
  }
});

const valueIn = (args: string[], name: string) => args[args.indexOf(name) + 1];

test('each harness runs side by side, only reads, and gives one form of record', async (t) => {
  const { desk, shop, tmp, home, run, allow, fakes, runs } = setUp(t);
  writeFileSync(join(shop, '.gitignore'), 'secret.txt\n');
  for (const name of ['secret.txt', 'página.md']) writeFileSync(join(shop, name), 'x');
  await allow('openai', 'google');
  const ended = await Promise.all(['claude', 'gpt', 'gemini', 'claude-in-agy'].map((family) => run('research-code', '--as', family)));
  const starts = new Map(fakes.starts().map((start) => [valueIn(start.args, '--model'), start]));
  for (const [i, [family, model]] of Object.entries({ claude: 'opus:high', gpt: 'gpt-6.2-sol:high', gemini: 'gemini-4-neon-high', 'claude-in-agy': 'claude-opus-5-5-high' }).entries()) {
    const { code, found, stderr } = ended[i];
    assert.equal(code, 0, stderr);
    const { resumeId, ...record } = found;
    assert.deepEqual(record, { status: 'done', family, model, summary: 'The shop has three pages.', commits: [], tests: '', openQuestions: [] });
    assert.match(resumeId, /^[\w-]{36}$/);
  }
  const [claude, pi, agy] = ['opus', 'openai-codex/gpt-6.2-sol:high', 'gemini-4-neon-high'].map((model) => starts.get(model)!);

  const reading = 'Read,Grep,Glob';
  for (const [name, value] of [['--tools', reading], ['--allowed-tools', reading], ['--permission-mode', 'dontAsk'], ['--permission-prompts', 'none'], ['--effort', 'high']]) assert.equal(valueIn(claude.args, name), value, name);
  assert.ok(claude.args.includes('--strict-mcp-config'));
  assert.equal(valueIn(pi.args, '--tools'), 'read,grep,find,ls');
  for (const name of ['--no-mcp', '--no-extensions', '--no-approve']) assert.ok(pi.args.includes(name), name);
  const { permissions } = JSON.parse(valueIn(agy.args, '--settings'));
  assert.deepEqual(permissions.deny, [
    'read_file(~/diary)', 'command(*)', 'write_file(*)',
    `read_file(${home}/.ssh)`, `read_file(${home}/.aws)`, `read_file(${home}/.gnupg)`, `read_file(${home}/.pi/agent)`, 'read_file(/code/dotfiles/ssh/config)',
  ]);
  assert.deepEqual([permissions.allow, permissions.ask], [undefined, undefined]);
  for (const name of ['--no-server', '--disable-slash-commands', '--print-timeout']) assert.ok(agy.args.includes(name), name);

  assert.deepEqual([claude.cwd, pi.cwd], [shop, shop]);
  assert.notEqual(agy.cwd, shop, 'the AGENTS.md of the repository stays out of its prompt');
  assert.deepEqual(Object.keys(agy.files!), ['files.txt']);
  assert.deepEqual(agy.files!['files.txt'].split('\n').filter((name) => /secret|ignore|gina/.test(name)), ['.gitignore', 'página.md']);
  assert.ok(agy.input.includes(join(agy.cwd, 'files.txt')), 'agy cannot list a folder');
  for (const { input } of [claude, pi]) assert.ok(!input.includes('files.txt'));
  for (const { env, input, name } of [claude, pi, agy]) {
    for (const key of ['HC_TERMINAL_ID', 'REX_BLOCK', 'AI_NOTEBOOK_PATH']) assert.ok(!env.includes(key), `${name} ${key}`);
    assert.match(input, /How many pages does the shop have\?$/);
    assert.ok(input.includes(shop), name);
  }
  assert.deepEqual(readdirSync(tmp), [], 'no prompt or answer stays behind');
  assert.deepEqual(runs().map(({ task, kind, record }) => [task, kind, record.status]), Array(4).fill(['pages', 'research-code', 'done']));
  assert.ok(!JSON.stringify(runs()).includes('How many pages'), desk);
});

test('without his yes nothing is started, also not by name, and no family does what it may not', async (t) => {
  const { run, helper, allow, fakes, shop, bakery, brief, desk, runs } = setUp(t);
  const refuses = async (ended: ReturnType<typeof helper>, why: RegExp) => {
    const { code, stdout, stderr } = await ended;
    assert.deepEqual([code === 0, stdout], [false, ''], String(why));
    assert.match(stderr, why);
  };
  for (const family of ['gpt', 'gemini', 'claude-in-agy']) await refuses(run('research-code', '--as', family), /no yes of the user/);
  await allow('openai', 'google');
  await refuses(run('build', '--as', 'gemini'), /agy only reads/);
  await refuses(run('research-web', '--as', 'gpt'), /no tool for the web/);
  await refuses(run('research-code', '--as', 'gemini:gpt-6-luna'), /no model of gemini/);
  await refuses(run('research-code', '--as', 'codex'), /--as/);
  await refuses(run('review'), /--built-by/);
  await refuses(helper('run', desk, 'pages', 'research-code', '--cwd', bakery, '--brief', brief), /not in the repository of this desk/);
  await refuses(helper('run', desk, '../x', 'research-code', '--cwd', shop, '--brief', brief), /task/);
  await refuses(helper('run', desk, 'pages', 'research-code', '--cwd', shop, '--brief', `${brief}.gone`), /ENOENT|read/);
  assert.deepEqual([fakes.starts(), runs()], [[], []]);
});

/** Holds the lock of the helpers in a home of the pages, for a process that `ps` is asked about only by who waits for it. */
function holdLock(t: TestContext, pagesHome: string) {
  const holder = spawn('/bin/sleep', ['120'], { stdio: 'ignore' });
  t.after(() => holder.kill('SIGKILL'));
  const lock = join(pagesHome, 'helpers.lock');
  writeFileSync(lock, `${holder.pid}\n`);
  /** Says who waits for the lock, among those that have `folder` on their `PATH`. */
  const waitersIn = (folder: string) => {
    const looked = gate(folder, 'ps', String(holder.pid));
    looked.open();
    return looked.callers;
  };
  return { waitersIn, release: () => rmSync(lock) };
}

test('a yes that the user takes back in the settings stops the next run, for that vendor and repository alone', async (t) => {
  const { start, bin, shop, bakery, brief, fakes } = setUp(t);
  const pages = await startPages(t);
  const env = { AGENT_PAGES_HOME: pages.folder('home') };
  const desks = [[shop, 'shop-desk'], [bakery, 'bakery-desk']] as const;
  const [desk, bakeryDesk] = await Promise.all(desks.map(async ([repo, name]) => {
    await pages.briefIn(repo, name, workstream('pages'));
    return pages.folder(name);
  }));
  const sent = (n: number) => {
    mkdirSync(join(desk, 'submissions'), { recursive: true });
    mkdirSync(join(bakeryDesk, 'submissions'), { recursive: true });
    for (const dir of [desk, bakeryDesk]) {
      writeFileSync(join(dir, 'submissions', `${n}.json`), JSON.stringify({ brief: 1, submission: { submittedAt: new Date().toISOString(), notes: 'Yes', workstreams: [] } }));
    }
  };
  const allow = (dir: string, vendor: string, n: number) => start(['allow', dir, vendor, '--submission', String(n)], env).ended;
  const run = (dir: string, family: string, ...more: string[]) =>
    start(['run', dir, 'pages', 'research-code', '--brief', brief, ...(more.length ? more : ['--cwd', dir === desk ? shop : bakery, '--as', family])], env).ended;
  const root = (await pages.briefIn(shop, 'shop-desk', workstream('pages'))).replace(/t\/.*/, '');
  const settings = async (repo: string, path = '', body?: object, headers: Record<string, string> = { origin: new URL(root).origin }) => {
    const res = await fetch(`${root}${tenantPath(repo)}api/helpers${path}`, body && { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: res.status, body: res.ok ? await res.json() : await res.text() };
  };
  const yes = async (repo: string) => (await settings(repo)).body.vendors.filter((v: any) => v.isAllowed).map((v: any) => v.vendor);

  sent(4);
  assert.deepEqual(await yes(shop), []);
  for (const vendor of ['openai', 'google']) for (const dir of [desk, bakeryDesk]) assert.equal((await allow(dir, vendor, 4)).code, 0);
  assert.deepEqual([await yes(shop), await yes(bakery)], [['openai', 'google'], ['openai', 'google']]);
  const first = await run(desk, 'gpt');
  assert.equal(first.code, 0, first.stderr);

  assert.equal((await settings(shop, '/take-back', { vendor: 'openai' }, {})).status, 403);
  for (const vendor of ['anthropic', 'takenBack', undefined]) assert.equal((await settings(shop, '/take-back', { vendor })).status, 400);
  assert.equal((await settings('/projects/nowhere', '/take-back', { vendor: 'openai' })).status, 404);
  assert.deepEqual(await yes(shop), ['openai', 'google']);
  const { body } = await settings(shop, '/take-back', { vendor: 'openai' });
  assert.deepEqual(body.vendors.map((v: any) => [v.vendor, v.isAllowed, Object.keys(v.links)]), [['openai', false, []], ['google', true, ['takeBack']]], 'no link gives a yes');

  const begun = fakes.starts().length;
  for (const refused of [await run(desk, 'gpt'), await run(desk, 'gpt', '--resume', first.found.resumeId)]) {
    assert.deepEqual([refused.code, refused.stdout], [1, '']);
    assert.match(refused.stderr, /no yes of the user for openai in shop/);
  }
  assert.equal(fakes.starts().length, begun);
  for (const [dir, family] of [[desk, 'gemini'], [bakeryDesk, 'gpt']]) assert.equal((await run(dir, family)).code, 0, family);

  const old = await allow(desk, 'openai', 4);
  assert.equal(old.code, 1);
  assert.match(old.stderr, /took his yes for openai back/);
  assert.deepEqual(await yes(shop), ['google']);
  writeFileSync(join(desk, 'submissions', '6.json'), JSON.stringify({ brief: 1, submission: { submittedAt: 'yesterday', notes: 'Yes', workstreams: [] } }));
  assert.match((await allow(desk, 'openai', 6)).stderr, /took his yes for openai back/);
  sent(7);
  assert.equal((await settings(shop, '/take-back', { vendor: 'openai' })).status, 200);
  assert.match((await allow(desk, 'openai', 7)).stderr, /took his yes for openai back/, 'sent between two presses');
  sent(5);
  const vendorsFile = join(pages.folder('home'), 'vendors.json');
  const saved = readFileSync(vendorsFile, 'utf8');
  for (const takenBack of [7, 'yesterday']) {
    const all = JSON.parse(saved);
    all[tenantKey(shop)].takenBack.openai = takenBack;
    writeFileSync(vendorsFile, JSON.stringify(all));
    assert.equal((await allow(desk, 'openai', 5)).code, 1, `taken back ${takenBack}`);
  }
  writeFileSync(vendorsFile, saved);
  assert.equal((await allow(desk, 'openai', 5)).code, 0);
  assert.equal((await run(desk, 'gpt')).code, 0, 'a new yes counts');

  const before = readFileSync(vendorsFile, 'utf8');
  const lock = holdLock(t, pages.folder('home'));
  const [waitingServer, waitingCommands] = [pages.folder(''), bin].map(lock.waitersIn);
  assert.deepEqual(await settings(shop, '/take-back', { vendor: 'google' }), { status: 503, body: 'a helper is starting, so try again in a moment' });
  const looks = waitingServer().length;
  let isBack = false;
  const back = settings(shop, '/take-back', { vendor: 'google' }).finally(() => { isBack = true; });
  const again = start(['allow', bakeryDesk, 'google', '--submission', '5'], env);
  await until(() => [waitingServer().length > looks, waitingCommands().includes(again.child.pid!)], [true, true]);
  assert.deepEqual([isBack, again.child.exitCode, readFileSync(vendorsFile, 'utf8')], [false, null, before], 'both wait for the lock');
  lock.release();
  assert.deepEqual([(await back).status, (await again.ended).code], [200, 0]);
  assert.deepEqual([await yes(shop), await yes(bakery)], [['openai'], ['openai', 'google']]);
  assert.equal(JSON.parse(readFileSync(vendorsFile, 'utf8'))[tenantKey(bakery)].google.submission, 5);
});

/** Takes the yes away as the settings do, without the lock. */
function dropYes(pagesHome: string, tenant: string, vendor: string) {
  const path = join(pagesHome, 'vendors.json');
  const all = JSON.parse(readFileSync(path, 'utf8'));
  delete all[tenantKey(tenant)][vendor];
  writeFileSync(path, JSON.stringify(all));
}

test('a helper does not begin when its yes is taken back while its plan is looked up, the lock is held or the work is prepared', async (t) => {
  const { start, allow, bin, desk, shop, pagesHome, brief, fakes, runs } = setUp(t);
  const begin = (...args: string[]) => start(['run', desk, 'pages', 'research-code', '--cwd', shop, '--brief', brief, ...args]);
  const refused = async ({ ended }: ReturnType<typeof start>, vendor: string) => {
    const { code, stdout, stderr } = await ended;
    assert.deepEqual([code, stdout, fakes.starts(), runs()], [1, '', [], []]);
    assert.match(stderr, new RegExp(`nobody may have this work now:\\n.*no yes of the user for ${vendor} in shop`));
  };
  await allow('openai', 'google');

  const usage = gate(bin, 'agy', 'usage');
  const looking = begin('--as', 'gemini');
  await until(() => usage.callers().length, 1);
  dropYes(pagesHome, shop, 'google');
  usage.open();
  await refused(looking, 'google');
  assert.doesNotMatch(looking.text.stderr, /begins/);

  const lock = holdLock(t, pagesHome);
  const waiting = lock.waitersIn(bin);
  const locked = begin('--as', 'gpt');
  await until(() => waiting().includes(locked.child.pid!), true);
  dropYes(pagesHome, shop, 'openai');
  lock.release();
  await refused(locked, 'openai');
  assert.doesNotMatch(locked.text.stderr, /begins/);

  await allow('google');
  const files = gate(bin, 'git', 'ls-files');
  const preparing = begin('--as', 'gemini');
  try {
    await until(() => files.callers().length, 1);
    assert.equal(runs().length, 1, 'it has its place');
    dropYes(pagesHome, shop, 'google');
  } finally {
    files.open();
  }
  await refused(preparing, 'google');
  assert.doesNotMatch(preparing.text.stderr, /begins/);
});

test('a run that waits for a place starts no helper once its yes is taken back', async (t) => {
  const { start, allow, desk, otherDesk, shop, pagesHome, brief, fakes } = setUp(t, { pi: { hangs: true } });
  await allow('openai');
  const begin = (dir: string) => start(['run', dir, 'pages', 'research-code', '--cwd', shop, '--brief', brief, '--as', 'gpt']);
  const three = [begin(otherDesk), begin(otherDesk), begin(otherDesk)];
  await until(() => fakes.starts().length, 3);
  const waiting = begin(desk);
  await until(() => /waits for a place/.test(waiting.text.stderr), true);
  dropYes(pagesHome, shop, 'openai');
  three[0].child.kill('SIGTERM');
  await until(() => waiting.child.exitCode !== null || fakes.starts().length > 3, true);
  assert.equal(fakes.starts().length, 3);
  const { code, stderr } = await waiting.ended;
  assert.equal(code, 1);
  assert.match(stderr, /no yes of the user for openai in shop/);
  for (const { child } of three) child.kill('SIGTERM');
  for (const { ended } of three) await ended;
});

test('a run works in a worktree of the repository, with the model that was named and nothing of a used-up plan', async (t) => {
  const { root, shop, desk, brief, helper, run, allow, fakes } = setUp(t, { pi: { left: 3 } });
  await allow('openai');
  const worktree = addWorktree(shop, join(root, 'side'));
  const { code } = await helper('run', desk, 'pages', 'research-code', '--cwd', worktree, '--brief', brief, '--as', 'gpt:gpt-6-luna');
  assert.equal(code, 0, 'his word wins over the 15 percent');
  assert.deepEqual([fakes.starts()[0].cwd, valueIn(fakes.starts()[0].args, '--model')], [worktree, 'openai-codex/gpt-6-luna']);
  fakes.set({ pi: { left: 0 } });
  const refused = await run('research-code', '--as', 'gpt');
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /0% of its plan is left/);
  assert.equal(fakes.starts().length, 1);
});

test('a build by Claude keeps his rules and names the commits that are there', async (t) => {
  const { run, fakes } = setUp(t, { claude: { commits: 'feat: add a page', answer: { summary: 'Added it.', tests: '3 pass' } } });
  const { code, found } = await run('build');
  assert.equal(code, 0);
  assert.match(found.commits.join(), /^[0-9a-f]{7,} feat: add a page$/);
  assert.equal(found.tests, '3 pass');
  const { args, input } = fakes.starts()[0];
  assert.deepEqual([valueIn(args, '--permission-mode'), valueIn(args, '--permission-prompts')], ['auto', 'none']);
  for (const name of ['--tools', '--allowed-tools', '--settings', '--setting-sources', '--dangerously-skip-permissions']) assert.ok(!args.includes(name), name);
  assert.match(input, /do not push/i);
});

test('GPT gets the tools to build by the table, and only the reading ones for a review', async (t) => {
  const { run, shop, allow, fakes } = setUp(t, { pi: { commits: 'feat: add a page', answer: { summary: 'Added it.', tests: '3 pass' } } });
  await allow('openai');
  for (const kind of ['build', 'build-described', 'looks']) {
    const { code, found, stderr } = await run(kind);
    assert.equal(code, 0, stderr);
    assert.deepEqual([found.family, found.tests], ['gpt', '3 pass'], kind);
    assert.match(found.commits.join(), /^[0-9a-f]{7,} feat: add a page$/);
    const { name, args, cwd, input } = fakes.starts().at(-1)!;
    assert.deepEqual([name, cwd, valueIn(args, '--tools')], ['pi', shop, 'read,grep,find,ls,bash,edit,write'], kind);
    for (const flag of ['--no-mcp', '--no-extensions', '--no-approve']) assert.ok(args.includes(flag), flag);
    assert.match(input, /do not push, merge, open a pull request, or send or post/i);
  }
  fakes.set({ pi: {} });
  const head = () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: shop, encoding: 'utf8' });
  const before = head();
  assert.equal((await run('review', '--built-by', 'claude')).found.family, 'gpt');
  assert.equal(head(), before);
  const { args, input } = fakes.starts().at(-1)!;
  assert.equal(valueIn(args, '--tools'), 'read,grep,find,ls');
  assert.match(input, /You only read files/);
});

test('a build keeps its answer after any amount of output', async (t) => {
  // A line of JSON can hold U+2028, where `readline` would cut it.
  const summary = 'Added it.\u2028It has a test.';
  const { run, allow } = setUp(t, { pi: { commits: 'feat: add a page', isNoisy: true, answer: { summary } } });
  await allow('openai');
  const noisy = await run('build');
  assert.deepEqual([noisy.code, noisy.found?.status, noisy.found?.summary], [0, 'done', summary], noisy.stderr);
  assert.match(noisy.found.commits.join(), /^[0-9a-f]{7,} feat: add a page$/);
});

test('the record of a build names its commits also when nobody can read the output', async (t) => {
  const { run, runs, allow } = setUp(t, { pi: { commits: 'feat: add a menu', isUnreadable: true } });
  await allow('openai');
  const { code, found, stderr } = await run('build');
  assert.deepEqual([code, found?.status], [3, 'failed'], stderr);
  assert.match(found.summary, /output could not be read/);
  assert.match(found.commits.join(), /^[0-9a-f]{7,} feat: add a menu$/);
  assert.deepEqual(runs().at(-1).record, found);
});

test('a refused step, a failure, a used-up plan and an answer in another form are never done', async (t) => {
  const { run, runs, allow, fakes, settings } = setUp(t);
  await allow('openai', 'google');
  for (const [family, does, status, says] of [
    ['gemini', { refused: true }, 'blocked', /command/],
    ['gemini', { error: 'print timeout' }, 'failed', /print timeout/],
    ['gemini', { error: 'quota exhausted for this model' }, 'limit', /quota/],
    ['gemini', { says: 'Three pages.' }, 'failed', /Three pages\./],
    ['claude', { error: 'Something broke' }, 'failed', /Something broke/],
    ['claude', { error: "You've hit your weekly limit · resets Jan 3" }, 'limit', /weekly limit/],
    ['claude', { dies: true }, 'failed', /./],
    ['gpt', { error: 'You have hit your ChatGPT usage limit (business plan). Try again in ~90 min.' }, 'limit', /usage limit/],
    ['gpt', { says: 'Three pages.' }, 'failed', /Three pages\./],
    ['gpt', { says: '```json\n{"status":"done"}\n```' }, 'failed', /"done"/],
    ['gpt', { answer: { status: 'blocked', openQuestions: ['Which shop?'] } }, 'blocked', /three pages/],
  ] as const) {
    fakes.set({ [{ gemini: 'agy', claude: 'claude', gpt: 'pi' }[family]]: does });
    const { code, found, stderr } = await run('research-code', '--as', family);
    assert.deepEqual([found?.status, code], [status, 3], `${family} ${JSON.stringify(does)} ${stderr}`);
    assert.match(found.summary, says);
  }
  fakes.set({ claude: { refused: true } });
  const { found } = await run('build', '--as', 'claude');
  assert.match(found.openQuestions.join(), /refused.*shop deploy/i);

  fakes.set({ agy: {} });
  const before = fakes.starts().length;
  for (const broken of ['{', '{"permissions":{}}']) {
    writeFileSync(settings, broken);
    const { code, stderr } = await run('research-code', '--as', 'gemini');
    assert.equal(code, 1);
    assert.match(stderr, /deny/);
    assert.equal(runs().at(-1).record.status, 'failed');
  }
  assert.equal(fakes.starts().length, before, 'agy never starts without his deny list');
});

test('the fourth helper on a plan goes to the next choice, or waits for a place when its family is named', async (t) => {
  const { run, start, helper, allow, fakes, otherDesk, shop, brief, desk, runs } = setUp(t, { pi: { hangs: true } });
  await allow('openai', 'google');
  const begin = (dir: string, ...args: string[]) => start(['run', dir, 'pages', 'research-code', '--cwd', shop, '--brief', brief, ...args]);
  const three = [begin(desk), begin(desk), begin(otherDesk)];
  await until(() => fakes.starts().length, 3);
  const four = await run('research-code');
  assert.equal(four.found.family, 'gemini');
  assert.equal((await helper('limits')).found.gpt.running, 3);
  const waiting = begin(desk, '--as', 'gpt');
  await until(() => /waits for a place/.test(waiting.text.stderr), true);
  assert.equal(runs().filter(({ record }) => !record).length, 2, 'it holds no place while it waits');

  // Nobody can clean up after this one.
  const { command, helper: model } = runs(otherDesk)[0];
  for (const { pid } of [command, model]) process.kill(pid, 'SIGKILL');
  await until(() => fakes.starts().filter(({ name }) => name === 'pi').length, 4);
  for (const { child } of [...three, waiting]) child.kill('SIGTERM');
  for (const { ended } of [three[0], three[1], waiting]) {
    const { code, found } = await ended;
    assert.deepEqual([code, found.status], [143, 'failed']);
    assert.match(found.summary, /stopped/);
  }
  assert.equal((await helper('limits')).found.gpt.running, 0);
});

test('of four runs that begin at once three get the same plan, and the last one goes to the next choice', async (t) => {
  const { start, allow, fakes, shop, brief, desk, runs } = setUp(t, { pi: { hangs: true }, agy: { hangs: true } });
  await allow('openai', 'google');
  const four = [1, 2, 3, 4].map(() => start(['run', desk, 'pages', 'research-code', '--cwd', shop, '--brief', brief]));
  await until(() => fakes.starts().length, 4);
  assert.deepEqual(runs().map(({ family }) => family).sort(), ['gemini', 'gpt', 'gpt', 'gpt']);
  for (const { child } of four) child.kill('SIGTERM');
  for (const { ended } of four) assert.equal((await ended).found.status, 'failed');
});

test('a helper whose command was killed still holds its place, and one that never ends is ended', async (t) => {
  const { start, helper, fakes, shop, brief, desk, runs } = setUp(t, { claude: { hangs: true } });
  const args = ['run', desk, 'pages', 'research-code', '--cwd', shop, '--brief', brief];
  const { child, ended } = start(args);
  await until(() => fakes.starts().length, 1);
  await until(() => Boolean(runs()[0].helper), true);
  child.kill('SIGKILL');
  await ended;
  const { pid } = fakes.starts()[0];
  t.after(() => { try { process.kill(pid, 'SIGKILL'); } catch {} });
  assert.equal((await helper('limits')).found.claude.running, 1);
  process.kill(pid, 'SIGKILL');
  const running = async () => (await helper('limits')).found.claude.running;
  await until(running, 0);

  const late = await start(args, { EA_HELPER_SECONDS: '0.5' }).ended;
  assert.deepEqual([late.code, late.found.status], [3, 'failed']);
  assert.match(late.found.summary, /did not end in time/);
  assert.throws(() => process.kill(fakes.starts()[1].pid, 0), 'nothing of it runs on');
});

test('a run can be resumed by the same family for the same kind of work, and a reviewer is never the builder', async (t) => {
  const { run, helper, allow, fakes, desk, shop, brief } = setUp(t);
  await allow('openai', 'google');
  const resume = (id: string, kind: string) => helper('run', desk, 'pages', kind, '--brief', brief, '--resume', id, ...(kind === 'review' ? ['--built-by', 'claude'] : []));
  const again = async (family: string, ...expected: string[]) => {
    const first = (await run('research-code', '--as', family)).found;
    const second = await resume(first.resumeId, 'research-code');
    assert.equal(second.code, 0, second.stderr);
    assert.deepEqual([second.found.family, second.found.model, second.found.resumeId], [family, first.model, first.resumeId]);
    const { args } = fakes.starts().at(-1)!;
    assert.equal(valueIn(args, expected[0]), first.resumeId);
    return first.resumeId;
  };
  await again('claude', '--resume');
  await again('gpt', '--session-id');
  assert.equal(fakes.starts().at(-1)!.cwd, shop);
  assert.equal(await again('gemini', '--conversation'), CONVERSATION);

  const built = (await run('build')).found;
  const count = fakes.starts().length;
  const asReviewer = await resume(built.resumeId, 'review');
  assert.equal(asReviewer.code, 1);
  assert.match(asReviewer.stderr, /was a build/);
  assert.match((await resume('0000', 'build')).stderr, /no run/);
  assert.equal(fakes.starts().length, count);
});

test('a helper that crashed goes on with --resume, and no session gets two helpers at once', async (t) => {
  const { start, helper, fakes, shop, brief, desk, runs } = setUp(t, { claude: { hangs: true } });
  const { ended } = start(['run', desk, 'pages', 'build', '--cwd', shop, '--brief', brief]);
  await until(() => Boolean(runs()[0]?.helper) && fakes.starts().length === 1, true);
  const { resumeId, command, helper: model } = runs()[0];
  const resume = ['run', desk, 'pages', 'build', '--brief', brief, '--resume', resumeId];
  assert.match((await helper(...resume)).stderr, /still runs/);
  for (const { pid } of [command, model]) process.kill(pid, 'SIGKILL');
  await ended;

  const two = [start(resume), start(resume)];
  await until(() => fakes.starts().length, 2);
  const refused = await Promise.race(two.map(({ ended }) => ended));
  assert.deepEqual([refused.code, refused.stdout], [1, '']);
  assert.match(refused.stderr, /still runs/);
  for (const { child } of two) child.kill('SIGTERM');
  for (const { ended } of two) await ended;
  assert.equal(fakes.starts().length, 2);
});

test('nothing of a helper runs on once its command ends', async (t) => {
  const { root, run, start, fakes, shop, brief, desk, runs } = setUp(t);
  const left = join(root, 'left.pid');
  const isGone = (pid: number) => { try { process.kill(pid, 0); return false; } catch { return true; } };
  /** Which of them go on: one in the group of the helper, and three in groups of their own, the last one without a parent. */
  let pids: number[] = [];
  const goOn = () => {
    pids = JSON.parse(readFileSync(left, 'utf8'));
    return pids.map((pid) => !isGone(pid));
  };
  const none = [false, false, false, false];
  const stranger = spawn('/bin/sleep', ['120'], { detached: true, stdio: 'ignore' });
  t.after(() => {
    stranger.kill('SIGKILL');
    for (const pid of pids) try { process.kill(pid, 'SIGKILL'); } catch {}
  });
  for (const does of [{}, { dies: true }]) {
    fakes.set({ claude: { ...does, leaves: left } });
    const { found } = await run('research-code');
    assert.equal(found.status, does.dies ? 'failed' : 'done');
    await until(goOn, none);
  }
  fakes.set({ claude: { hangs: true, leaves: left } });
  const late = await start(['run', desk, 'pages', 'research-code', '--cwd', shop, '--brief', brief], { EA_HELPER_SECONDS: '2' }).ended;
  assert.match(late.found.summary, /did not end in time/);
  await until(goOn, none);
  for (const signals of [1, 2]) {
    fakes.set({ claude: { hangs: true, isDeaf: true, leaves: left } });
    const count = fakes.starts().length;
    const { child, ended } = start(['run', desk, 'pages', 'research-code', '--cwd', shop, '--brief', brief]);
    await until(() => fakes.starts().length === count + 1 && Boolean(runs().at(-1).helper), true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const { pid } = runs().at(-1).helper;
    t.after(() => { try { process.kill(-pid, 'SIGKILL'); } catch {} });
    const began = Date.now();
    child.kill('SIGTERM');
    if (signals === 2) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      child.kill('SIGTERM');
    }
    const { code, found } = await ended;
    assert.deepEqual([code, found?.status], [143, 'failed'], `${signals} signals`);
    assert.equal(Date.now() - began < 4_000, signals === 2, 'it gets time to end, until a second signal');
    await until(() => isGone(pid), true);
    await until(goOn, none);
  }
  assert.ok(!isGone(stranger.pid!));
});

test('signals that come while the record is made leave it whole', async (t) => {
  const { root, tmp, start, fakes, shop, brief, desk, runs } = setUp(t, { claude: { hangs: true } });
  const reads = join(root, 'reads');
  const git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  writeFileSync(join(root, 'bin', 'git'), `#!/bin/sh\nif [ "$1" = log ]; then touch '${reads}'; sleep 1; fi\nexec '${git}' "$@"\n`, { mode: 0o755 });
  const { child, ended } = start(['run', desk, 'pages', 'build', '--cwd', shop, '--brief', brief]);
  await until(() => fakes.starts().length, 1);
  await until(() => Boolean(runs()[0].helper), true);
  child.kill('SIGTERM');
  await until(() => existsSync(reads), true);
  for (const signal of ['SIGTERM', 'SIGHUP', 'SIGTERM'] as const) {
    child.kill(signal);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const { found } = await ended;
  assert.equal(found?.status, 'failed');
  assert.deepEqual(runs()[0].record, found);
  assert.deepEqual(readdirSync(tmp).filter((name) => name.startsWith('ea-helper-run-')), []);
});

test('a folder of another repository stays closed when git is told of this one, and a helper gets no key and no session of the EA', async (t) => {
  const { start, allow, fakes, shop, bakery, brief, desk } = setUp(t);
  await allow('openai');
  const at = (folder: string, more: NodeJS.ProcessEnv) => start(['run', desk, 'pages', 'research-code', '--cwd', folder, '--brief', brief, '--as', 'gpt'], more).ended;
  for (const more of [{ GIT_DIR: join(shop, '.git') }, { GIT_DIR: join(shop, '.git'), GIT_COMMON_DIR: join(shop, '.git'), GIT_WORK_TREE: shop }]) {
    const { code, stderr } = await at(bakery, more);
    assert.equal(code, 1);
    assert.match(stderr, /not in the repository of this desk/);
  }
  assert.equal(fakes.starts().length, 0);
  const dropped = ['GIT_DIR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_PID', 'EA_HANDOVER'];
  const { code } = await at(shop, { ...Object.fromEntries(dropped.map((name) => [name, '1'])), GIT_DIR: join(bakery, '.git'), EA_HANDOVER: '' });
  assert.equal(code, 0);
  assert.deepEqual(fakes.starts()[0].env.filter((name) => dropped.includes(name)), []);
});

test('a reviewer is of the family of the builder only when no other may or can', async (t) => {
  const { helper, desk, allow, fakes } = setUp(t, { pi: { left: null } });
  await allow('openai');
  const review = async (builtBy: string) => named((await helper('pick', desk, 'review', '--built-by', builtBy)).found);
  assert.equal(await review('claude'), 'gpt:gpt-6.3-astra:high', 'also when its limit is not known');
  fakes.set({ pi: { left: 3 } });
  assert.equal(await review('claude'), 'claude:opus:high');
  await allow('google');
  fakes.set({ claude: { left: 3 }, pi: { left: 80 }, agy: { left: 3 } });
  assert.equal(await review('gpt'), 'gpt:gpt-6.3-astra:high', 'Claude in agy stays the last resort');
});

test('a helper does not begin when the page asked for the desk while its plan was looked up', async (t) => {
  const { start, allow, desk, shop, brief, fakes } = setUp(t, { agy: { slow: 3 } });
  await allow('google');
  const at = new Date().toISOString();
  const { ended } = start(['run', desk, 'pages', 'research-code', '--cwd', shop, '--brief', brief, '--as', 'gemini'], {
    AI_AGENT: 'claude-code_2-1-0_agent', CLAUDE_PID: String(process.pid), ANTIGRAVITY_CONVERSATION_ID: '', CODEX_THREAD_ID: '',
  });
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  writeHandover(desk, { h: 1, from: { pid: process.pid, at, terminal: 't1' }, own: true, tokens: 250_000, askedAt: at });
  const { code, stderr } = await ended;
  assert.equal(code, 1);
  assert.match(stderr, /hand this desk over/);
  assert.equal(fakes.starts().length, 0);
});

test('a run that waits for a place starts no helper once the page asked for the desk', async (t) => {
  const { start, allow, desk, otherDesk, shop, brief, fakes } = setUp(t, { pi: { hangs: true } });
  await allow('openai');
  const begin = (dir: string, more: NodeJS.ProcessEnv = {}) => start(['run', dir, 'pages', 'research-code', '--cwd', shop, '--brief', brief, '--as', 'gpt'], more);
  const three = [begin(otherDesk), begin(otherDesk), begin(otherDesk)];
  await until(() => fakes.starts().length, 3);
  const waiting = begin(desk, { AI_AGENT: 'claude-code_2-1-0_agent', CLAUDE_PID: String(process.pid), ANTIGRAVITY_CONVERSATION_ID: '', CODEX_THREAD_ID: '' });
  await until(() => /waits for a place/.test(waiting.text.stderr), true);
  const at = new Date().toISOString();
  writeHandover(desk, { h: 1, from: { pid: process.pid, at, terminal: 't1' }, own: true, tokens: 250_000, askedAt: at });
  three[0].child.kill('SIGTERM');
  await until(() => waiting.child.exitCode !== null || fakes.starts().length > 3, true);
  assert.equal(fakes.starts().length, 3);
  const { code, stderr } = await waiting.ended;
  assert.equal(code, 1);
  assert.match(stderr, /hand this desk over/);
  for (const { child } of three) child.kill('SIGTERM');
  for (const { ended } of three) await ended;
});

test('ea-page next names who works on what, and a run that stopped without a record until the work starts again', async (t) => {
  const { root, start, run, fakes, shop, brief, desk, runs, pagesHome, home } = setUp(t, { claude: { hangs: true } });
  const next = () => execFileSync(process.execPath, [join(CLI, '..', '..', '..', 'ea', 'cli.ts'), 'next', desk], { encoding: 'utf8', cwd: root, env: { ...process.env, HOME: home, AGENT_PAGES_HOME: pagesHome } });
  const { child, ended } = start(['run', desk, 'pages', 'research-code', '--cwd', shop, '--brief', brief]);
  await until(() => Boolean(runs()[0]?.helper) && fakes.starts().length === 1, true);
  assert.match(next(), /^note claude \(opus:high\) works on pages \(research-code\) since /m);

  for (const { pid } of [runs()[0].command, runs()[0].helper]) process.kill(pid, 'SIGKILL');
  await ended;
  assert.doesNotMatch(next(), /works on pages/);
  assert.match(next(), new RegExp(`^note claude stopped on pages \\(research-code\\) without a record.*${shop}.*${runs()[0].resumeId}`, 'm'));
  assert.equal(child.killed, false);

  fakes.set({ claude: {} });
  await run('research-code');
  assert.doesNotMatch(next(), /on pages/);
});

test('an EA that is asked to hand its desk over, or has handed it over, starts no helper and stores no yes', async (t) => {
  const { start, desk, shop, brief, fakes, pagesHome } = setUp(t);
  const old = spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
  t.after(() => old.kill('SIGKILL'));
  const from = { pid: old.pid!, at: new Date().toISOString(), terminal: 't1' };
  writeHandover(desk, { h: 1, from, own: true, tokens: 250_000, askedAt: from.at });
  const attempt = (args = ['run', desk, 'pages', 'research-code', '--cwd', shop, '--brief', brief]) => start(args, {
    AI_AGENT: 'claude-code_2-1-0_agent', CLAUDE_PID: String(old.pid), ANTIGRAVITY_CONVERSATION_ID: '', CODEX_THREAD_ID: '',
  }).ended;
  const asked = await attempt();
  assert.equal(asked.code, 1);
  assert.match(asked.stderr, /hand this desk over/);
  settle(desk, readHandover(desk)!, { outcome: 'taken', to: { ...from, pid: process.pid, terminal: 't2' } });
  assert.match((await attempt()).stderr, /you are out of it/);
  assert.match((await attempt(['allow', desk, 'openai', '--submission', '4'])).stderr, /you are out of it/);
  assert.deepEqual([fakes.starts(), existsSync(join(pagesHome, 'vendors.json'))], [[], false]);
});
