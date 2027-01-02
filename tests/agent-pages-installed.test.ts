import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { guardScratch, until } from './page-harness.ts';

const repository = join(import.meta.dirname, '..');
const PARSER = 'invented-parser';
const LINTER = 'invented-linter';
const { packageManager } = JSON.parse(readFileSync(join(repository, 'package.json'), 'utf8'));
/** The first document of the lockfile, which pins the files of pnpm itself. */
const PINNED_PNPM = readFileSync(join(repository, 'pnpm-lock.yaml'), 'utf8').match(/^---$.*?^---$/ms)![0];
/** The pnpm of that version itself, because the one on the PATH can be a shim that needs the real home. */
const pnpm = execFileSync('pnpm', ['--config.verify-deps-before-run=false', 'exec', 'sh', '-c', 'echo "$npm_execpath"'],
  { cwd: repository, encoding: 'utf8' }).trim();

/** Packed after everything else, so only a complete package has it. */
const LAST_FILE = 'last.js';

type Versions = Record<string, string>;

/** A package `pnpm` of the version that the checkout names, which only runs the real one. */
function packPnpm(folder: string, tarball: string) {
  const version = packageManager.split('@')[1];
  const manifest = { name: 'pnpm', version, bin: { pnpm: 'pnpm' } };
  mkdirSync(join(folder, 'package'), { recursive: true });
  writeFileSync(join(folder, 'package/package.json'), JSON.stringify(manifest));
  writeFileSync(join(folder, 'package/pnpm'), `#!/bin/sh\nexec '${pnpm}' "$@"\n`, { mode: 0o755 });
  const file = execFileSync('tar', ['czf', '-', '-C', folder, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  const integrity = `sha512-${createHash('sha512').update(file).digest('base64')}`;
  return { file, metadata: { name: 'pnpm', 'dist-tags': { latest: version }, versions: { [version]: { ...manifest, dist: { tarball, integrity } } }, time: { [version]: '2026-01-01T00:00:00.000Z' } } };
}

/** Checkouts of the pages that need invented packages, a registry of this machine that has them, and one page server. */
async function setUp(t: TestContext) {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'agent-pages-installed-')));
  const guarded = guardScratch(scratch);
  const bin = join(scratch, 'bin');
  mkdirSync(bin);
  symlinkSync('/usr/bin/true', join(bin, 'open'));
  symlinkSync('/usr/bin/false', join(bin, 'hc'));
  // The packages that the pages import come from this folder above the checkouts, so the checks see only the invented ones.
  symlinkSync(join(repository, 'node_modules'), join(scratch, 'node_modules'));

  const asked: string[] = [];
  let answer: 'packages' | 'slowly' | 'halves' | 'errors' | 'nothing' = 'packages';
  const released: Record<string, Record<string, { dist: object; time: string }>> = {};
  let releasedAt = '2026-01-01T00:00:00.000Z';
  const registry = createServer((req, res) => {
    if (req.url === '/pnpm') return res.end(JSON.stringify(packedPnpm.metadata));
    if (req.url === '/pnpm.tgz') return res.end(packedPnpm.file);
    const versions = Object.entries(released[req.url!.slice(1)] ?? {});
    if (versions.length > 0) return res.end(JSON.stringify({
      name: req.url!.slice(1),
      'dist-tags': { latest: versions.at(-1)![0] },
      versions: Object.fromEntries(versions.map(([version, { dist }]) => [version, { name: req.url!.slice(1), version, dist }])),
      time: Object.fromEntries(versions.map(([version, { time }]) => [version, time])),
    }));
    asked.push(req.url!);
    const file = join(scratch, 'registry', req.url!);
    if (answer === 'nothing') return;
    if (answer === 'errors' || !existsSync(file)) return res.writeHead(404).end();
    const packed = readFileSync(file);
    if (answer === 'halves') res.write(packed.subarray(0, packed.length / 2));
    else setTimeout(() => res.end(packed), answer === 'slowly' ? 1_000 : 0);
  });
  registry.listen(0, '127.0.0.1');
  await once(registry, 'listening');
  const address = `http://127.0.0.1:${(registry.address() as AddressInfo).port}`;
  const packedPnpm = packPnpm(join(scratch, 'packed-pnpm'), `${address}/pnpm.tgz`);

  const env = {
    HOME: scratch,
    PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    AGENT_PAGES_HOME: join(scratch, 'home'),
    AGENT_PAGES_HOST: '127.0.0.1',
    AGENT_PAGES_PORT: '0',
    npm_config_cache: join(scratch, 'cache'),
    npm_config_registry: address,
    npm_config_fetch_retries: '0',
    pnpm_config_store_dir: join(scratch, 'store'),
    pnpm_config_registry: address,
    pnpm_config_fetch_retries: '0',
  };
  const run = (command: string, args: string[], extra = {}) => new Promise<{ code: number; output: string }>((resolve) => {
    execFile(command, args, { cwd: scratch, env: { ...env, ...extra } }, (err, stdout, stderr) =>
      resolve({ code: err ? Number(err.code) : 0, output: stdout + stderr }));
  });

  const pack = (name: string, version: string) => {
    const file = `${name}-${version}.tgz`;
    const packed = join(scratch, 'registry', file);
    if (!existsSync(packed)) {
      const source = join(scratch, 'packed', file, 'package');
      mkdirSync(source, { recursive: true });
      mkdirSync(dirname(packed), { recursive: true });
      const install = `echo ran > '${join(scratch, 'install-script-ran')}'`;
      writeFileSync(join(source, 'package.json'), JSON.stringify({ name, version, main: 'index.js', scripts: { install } }));
      writeFileSync(join(source, 'index.js'), 'module.exports = {};\n');
      writeFileSync(join(source, 'filler'), randomBytes(500_000));
      writeFileSync(join(source, LAST_FILE), '');
      const files = ['package.json', 'index.js', 'filler', LAST_FILE].map((name) => `package/${name}`);
      execFileSync('tar', ['czf', packed, '-C', dirname(source), ...files], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    }
    const integrity = `sha512-${createHash('sha512').update(readFileSync(packed)).digest('base64')}`;
    (released[name] ??= {})[version] = { dist: { integrity, tarball: `${address}/${file}` }, time: releasedAt };
    return `{integrity: ${integrity}, tarball: ${address}/${file}}`;
  };
  const lock = (root: string, dependencies: Versions, devDependencies: Versions = {}) => {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'invented-checkout', private: true, packageManager, dependencies, devDependencies }));
    const all = Object.entries({ ...dependencies, ...devDependencies });
    const importer = (kind: string, versions: Versions) => Object.keys(versions).length === 0 ? [] : [`    ${kind}:`,
      ...Object.entries(versions).flatMap(([name, version]) => [`      ${name}:`, `        specifier: ${version}`, `        version: ${version}`])];
    writeFileSync(join(root, 'pnpm-lock.yaml'), [
      PINNED_PNPM, "lockfileVersion: '9.0'", 'settings:', '  autoInstallPeers: true', '  excludeLinksFromLockfile: false',
      'importers:', all.length === 0 ? '  .: {}' : '  .:',
      ...importer('dependencies', dependencies), ...importer('devDependencies', devDependencies),
      'packages:', ...all.flatMap(([name, version]) => [`  ${name}@${version}:`, `    resolution: ${pack(name, version)}`]),
      'snapshots:', ...all.map(([name, version]) => `  ${name}@${version}: {}`), '',
    ].join('\n'));
  };
  const checkout = (name: string, dependencies: Versions, devDependencies?: Versions) => {
    const root = join(scratch, name);
    cpSync(join(repository, 'agent-pages'), join(root, 'agent-pages'), { recursive: true });
    // The overrides are for real packages, and pnpm refuses a lockfile without them.
    const [settings] = readFileSync(join(repository, 'pnpm-workspace.yaml'), 'utf8').split(/^overrides:$/m);
    writeFileSync(join(root, 'pnpm-workspace.yaml'), settings);
    lock(root, dependencies, devDependencies);
    return root;
  };

  const brief = join(scratch, 'brief.json');
  writeFileSync(brief, JSON.stringify({ title: 'Brief', asOf: '2026-01-01T00:00:00Z', summary: 'Update', workstreams: [
    { id: 'api', name: 'API', headline: 'Decide', status: 'on-track' },
  ] }));
  const cli = (root: string, ...args: string[]) => run(join(root, 'agent-pages/run-cli.sh'), ['ea/cli.ts', ...args]);
  const serverUrl = () => {
    const { port, token } = JSON.parse(readFileSync(join(scratch, 'home/server.json'), 'utf8'));
    return `http://127.0.0.1:${port}/${token}/`;
  };
  const serverPid = async () => (await (await fetch(`${serverUrl()}api/ping`)).json()).pid as number;
  t.after(async () => {
    registry.closeAllConnections();
    registry.close();
    try {
      if (!existsSync(join(scratch, 'home/server.json'))) return;
      const pid = await serverPid();
      await fetch(`${serverUrl()}api/stop`, { method: 'POST', body: JSON.stringify({ pid }) });
    } finally {
      await guarded.stop();
    }
  });
  return {
    scratch, bin, env, asked, run, lock, checkout, cli, serverPid, serverUrl,
    answerWith: (next: typeof answer) => { answer = next; },
    releaseAt: (time: Date) => { releasedAt = time.toISOString(); },
    releasePnpmAt: (time: Date) => { for (const version in packedPnpm.metadata.time) packedPnpm.metadata.time[version] = time.toISOString(); },
    install: (root: string, extra = {}) => run('bash', [join(root, 'agent-pages/install.sh')], extra),
    pushArgs: (desk: string) => ['brief', join(scratch, desk), brief],
    push: (root: string, desk: string) => cli(root, 'brief', join(scratch, desk), brief),
    pageStatus: async () => (await fetch(`${serverUrl()}t/shop/`)).status,
  };
}

const installedVersion = (root: string, name = PARSER) =>
  JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8')).version;

const isComplete = (root: string) => existsSync(join(root, 'node_modules', PARSER, LAST_FILE));

const INSTALLED_CHECKOUT = ['agent-pages', 'dist', 'node_modules', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'];

/** Makes only the server need the package, so without a check the command would stop the old server first. */
function importInServer(root: string) {
  const file = join(root, 'agent-pages/serve.ts');
  writeFileSync(file, `import '${PARSER}';\n${readFileSync(file, 'utf8')}`);
}

test('a push without its packages sends nothing and leaves the server running, and the command it prints repairs that', async (t) => {
  const { scratch, checkout, install, push, run, serverPid, pageStatus } = await setUp(t);
  const previous = checkout('old', {}, { [LINTER]: '1.0.0' });
  assert.equal((await install(previous)).code, 0);
  const first = await push(previous, 'first');
  assert.equal(first.code, 0, first.output);
  const old = await serverPid();

  const root = checkout("new user's", { [PARSER]: '1.0.0' });
  importInServer(root);
  const refused = await push(root, 'second');
  assert.equal(refused.code, 78, refused.output);
  assert.match(refused.output, /invented-parser/);
  assert.match(refused.output, /Nothing was sent/);
  assert.doesNotMatch(refused.output, /\n\s+at /);
  assert.equal(existsSync(join(scratch, 'second')), false);
  assert.equal(await serverPid(), old);
  assert.equal(await pageStatus(), 200);

  const commands = refused.output.split('\n').filter((line) => line.startsWith('  '));
  assert.equal(commands.length, 1, refused.output);
  const repair = await run('bash', ['-c', commands[0]]);
  assert.equal(repair.code, 0, repair.output);
  const second = await push(root, 'second');
  assert.equal(second.code, 0, second.output);
  assert.notEqual(await serverPid(), old);

  rmSync(join(root, 'node_modules'), { recursive: true });
  assert.equal(await pageStatus(), 200);
});

test('a command that started before its packages went missing does not stop the server', async (t) => {
  const { checkout, install, push, pushArgs, run, serverPid } = await setUp(t);
  const previous = checkout('old', {}, { [LINTER]: '1.0.0' });
  assert.equal((await install(previous)).code, 0);
  await push(previous, 'first');
  const old = await serverPid();
  const root = checkout('new', { [PARSER]: '1.0.0' });
  importInServer(root);
  const refused = await run(process.execPath, [join(root, 'agent-pages/ea/cli.ts'), ...pushArgs('second')]);
  assert.equal(refused.code, 1, refused.output);
  assert.match(refused.output, /invented-parser/);
  assert.equal(await serverPid(), old);
});

test('a server whose code does not load does not replace the running one, and the command says why', async (t) => {
  const { checkout, install, push, serverPid } = await setUp(t);
  const previous = checkout('old', {}, { [LINTER]: '1.0.0' });
  assert.equal((await install(previous)).code, 0);
  await push(previous, 'first');
  const old = await serverPid();
  const root = checkout('new', {}, { [LINTER]: '1.0.0' });
  assert.equal((await install(root)).code, 0);
  const file = join(root, 'agent-pages/serve.ts');
  writeFileSync(file, `import './invented-part.ts';\n${readFileSync(file, 'utf8')}`);
  const refused = await push(root, 'second');
  assert.equal(refused.code, 1, refused.output);
  assert.match(refused.output, /Cannot find module .*invented-part\.ts/);
  assert.match(refused.output, /the running server goes on/);
  assert.doesNotMatch(refused.output, /\n\s+at /);
  assert.equal(await serverPid(), old);
});

test('each half-finished or old install is refused, and the installer repairs it', async (t) => {
  const { scratch, checkout, cli, install, lock, env, asked, answerWith } = await setUp(t);
  const modules = (root: string) => join(root, 'node_modules');
  const listOf = (root: string) => join(modules(root), '.pnpm/lock.yaml');
  const killInstall = async (root: string, when: () => boolean) => {
    const installer = spawn('bash', [join(root, 'agent-pages/install.sh')], { detached: true, env, stdio: 'ignore' });
    await until(when, true);
    process.kill(-installer.pid!, 'SIGKILL');
    await once(installer, 'exit');
    answerWith('packages');
  };
  const states: Record<string, (root: string) => void | Promise<void>> = {
    'the lockfile moved on': (root) => lock(root, { [PARSER]: '2.0.0' }),
    'the install is one of npm': (root) => {
      rmSync(modules(root), { recursive: true });
      mkdirSync(join(modules(root), PARSER), { recursive: true });
      writeFileSync(join(modules(root), PARSER, 'package.json'), JSON.stringify({ name: PARSER, version: '1.0.0' }));
      writeFileSync(join(modules(root), '.package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: {} }));
    },
    'the list of pnpm is gone': (root) => rmSync(listOf(root)),
    'the link to the package is gone': (root) => rmSync(join(modules(root), PARSER)),
    'the folder of the package is gone': (root) => rmSync(realpathSync(join(modules(root), PARSER)), { recursive: true }),
    'the list of pnpm is newer than the files': (root) => {
      lock(root, { [PARSER]: '2.0.0' });
      cpSync(join(root, 'pnpm-lock.yaml'), listOf(root));
    },
    'the list of pnpm names other bytes': (root) => {
      writeFileSync(listOf(root), readFileSync(listOf(root), 'utf8').replace('sha512-', 'sha512-other'));
    },
    'the install was killed before the package came': async (root) => {
      lock(root, { [PARSER]: '3.0.0' });
      answerWith('nothing');
      const before = asked.length;
      await killInstall(root, () => asked.length > before);
    },
    'the install was killed while the package came': async (root) => {
      lock(root, { [PARSER]: '4.0.0' });
      answerWith('halves');
      const before = asked.length;
      await killInstall(root, () => asked.length > before && existsSync(join(root, 'node_modules.new')));
    },
  };
  for (const [state, damage] of Object.entries(states)) {
    const root = checkout(state.replaceAll(' ', '-'), { [PARSER]: '1.0.0' });
    assert.equal((await install(root)).code, 0, state);
    assert.equal((await cli(root, '--help')).code, 0, state);
    await damage(root);
    const refused = await cli(root, '--help');
    assert.equal(refused.code, 78, `${state}: ${refused.output}`);
    assert.match(refused.output, /invented-parser/, state);
    const repair = await install(root);
    assert.equal(repair.code, 0, `${state}: ${repair.output}`);
    assert.equal((await cli(root, '--help')).code, 0, state);
    assert.ok(isComplete(root), state);
    assert.deepEqual(readdirSync(root).sort(), INSTALLED_CHECKOUT, state);
  }
});

test('of two installs at once, the second waits for the first and then has nothing to do', async (t) => {
  const { scratch, checkout, install, asked, answerWith } = await setUp(t);
  const root = checkout('new', { [PARSER]: '1.0.0' });
  answerWith('slowly');
  const installs = await Promise.all(['one', 'two'].map((store) => install(root, { pnpm_config_store_dir: join(scratch, store) })));
  assert.deepEqual(installs.map(({ code }) => code), [0, 0], installs.map(({ output }) => output).join());
  assert.equal(installs.filter(({ output }) => output.includes('Waiting for another install')).length, 1);
  assert.ok(isComplete(root));
  assert.equal(asked.filter((url) => url.endsWith('.tgz')).length, 1);
});

test('a worktree inside an installed checkout does not use the packages of that checkout', async (t) => {
  const { checkout, cli, install } = await setUp(t);
  assert.equal((await install(checkout('main', { [PARSER]: '1.0.0' }))).code, 0);
  const refused = await cli(checkout('main/worktrees/inner', { [PARSER]: '1.0.0' }), '--help');
  assert.equal(refused.code, 78, refused.output);
  assert.match(refused.output, /invented-parser/);
});

test('a failed install keeps the old packages and the lockfile, and the commands stay refused', async (t) => {
  const { checkout, cli, install, lock, answerWith } = await setUp(t);
  const root = checkout('new', { [PARSER]: '1.0.0' });
  assert.equal((await install(root)).code, 0);
  lock(root, { [PARSER]: '2.0.0' });
  const lockfile = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8');
  answerWith('errors');
  assert.notEqual((await install(root)).code, 0);
  assert.deepEqual(readdirSync(root).sort(), INSTALLED_CHECKOUT);
  assert.equal(installedVersion(root), '1.0.0');
  assert.equal(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'), lockfile);
  assert.equal((await cli(root, '--help')).code, 78);
});

test('the installer takes the build tools too, and runs no script of a package', async (t) => {
  const { scratch, checkout, install } = await setUp(t);
  const root = checkout('new', { [PARSER]: '1.0.0' }, { [LINTER]: '1.0.0' });
  const { code, output } = await install(root);
  assert.equal(code, 0, output);
  assert.equal(installedVersion(root), '1.0.0');
  assert.equal(installedVersion(root, LINTER), '1.0.0');
  assert.equal(existsSync(join(scratch, 'install-script-ran')), false);
});

test('the installer refuses a version that is younger than a week, and keeps the old packages', async (t) => {
  const { checkout, install, lock, releaseAt } = await setUp(t);
  const root = checkout('new', { [PARSER]: '1.0.0' });
  assert.equal((await install(root)).code, 0);
  releaseAt(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000));
  lock(root, { [PARSER]: '2.0.0' });
  const refused = await install(root);
  assert.notEqual(refused.code, 0);
  assert.match(refused.output, /minimumReleaseAge/i);
  assert.equal(installedVersion(root), '1.0.0');
});

test('the installer refuses a pnpm that is younger than a week', async (t) => {
  const { checkout, install, releasePnpmAt } = await setUp(t);
  const root = checkout('new', { [PARSER]: '1.0.0' });
  releasePnpmAt(new Date(Date.now() - 6 * 24 * 60 * 60 * 1000));
  const refused = await install(root);
  assert.notEqual(refused.code, 0);
  assert.match(refused.output, /No matching version found for pnpm@/);
  assert.equal(existsSync(join(root, 'node_modules')), false);
});

test('a fetch of pnpm that was cut off does not stop the next install', async (t) => {
  const { scratch, checkout, install } = await setUp(t);
  // What a kill leaves where npm exec keeps its packages: the files, and no package.json above them.
  const kept = createHash('sha512').update(packageManager).digest('hex').slice(0, 16);
  const unpacked = join(scratch, 'cache/_npx', kept, 'node_modules/pnpm');
  mkdirSync(unpacked, { recursive: true });
  writeFileSync(join(unpacked, 'package.json'), JSON.stringify({ name: 'pnpm', version: packageManager.split('@')[1] }));
  const { code, output } = await install(checkout('new', { [PARSER]: '1.0.0' }));
  assert.equal(code, 0, output);
});

test('a personal setting of pnpm does not move the packages away from where the check looks', async (t) => {
  const { scratch, checkout, install } = await setUp(t);
  const settings = join(scratch, 'settings');
  mkdirSync(join(settings, 'pnpm'), { recursive: true });
  for (const [i, setting] of ['virtualStoreType: global', 'virtualStoreDir: node_modules/.elsewhere'].entries()) {
    writeFileSync(join(settings, 'pnpm/config.yaml'), `${setting}\n`);
    const { code, output } = await install(checkout(`new-${i}`, { [PARSER]: '1.0.0' }), { XDG_CONFIG_HOME: settings });
    assert.equal(code, 0, `${setting}: ${output}`);
  }
});

test('a lost link to a package that another package needs too is refused, and the installer repairs it', async (t) => {
  const { checkout, cli, install } = await setUp(t);
  const root = checkout('new', { [PARSER]: '1.0.0', [LINTER]: '1.0.0' });
  const lockfile = join(root, 'pnpm-lock.yaml');
  writeFileSync(lockfile, readFileSync(lockfile, 'utf8')
    .replace(`${PARSER}@1.0.0: {}`, `${PARSER}@1.0.0:\n    dependencies:\n      ${LINTER}: 1.0.0`));
  assert.equal((await install(root)).code, 0);
  rmSync(join(root, 'node_modules', LINTER));
  const refused = await cli(root, '--help');
  assert.equal(refused.code, 78, refused.output);
  assert.match(refused.output, /: invented-linter\./);
  assert.equal((await install(root)).code, 0);
  assert.equal(installedVersion(root, LINTER), '1.0.0');
  assert.equal((await cli(root, '--help')).code, 0);
});

test('a package that only another package needs is checked and installed too', async (t) => {
  const { scratch, checkout, cli, install } = await setUp(t);
  const root = checkout('new', { [PARSER]: '1.0.0' }, { [LINTER]: '1.0.0' });
  const lockfile = join(root, 'pnpm-lock.yaml');
  writeFileSync(lockfile, readFileSync(lockfile, 'utf8')
    .replace(`${PARSER}@1.0.0: {}`, `${PARSER}@1.0.0:\n    dependencies:\n      ${LINTER}: 1.0.0`));
  const { code, output } = await install(root);
  assert.equal(code, 0, output);
  const beside = join(realpathSync(join(root, 'node_modules', PARSER)), '..', LINTER);
  assert.ok(existsSync(join(beside, LAST_FILE)));
  rmSync(beside);
  const refused = await cli(root, '--help');
  assert.equal(refused.code, 78, refused.output);
  assert.match(refused.output, /: invented-linter\./);
});

test('the installer skips pnpm only when the pages are built and runtime packages are present', async (t) => {
  const { scratch, checkout, install } = await setUp(t);
  const complete = checkout('complete', { [PARSER]: '1.0.0' });
  assert.equal((await install(complete)).code, 0);
  const missing = checkout('missing', { [PARSER]: '1.0.0' });
  const optional = checkout('optional', {}, { [LINTER]: '1.0.0' });
  for (const name of ['package.json', 'pnpm-lock.yaml']) {
    const file = join(optional, name);
    writeFileSync(file, readFileSync(file, 'utf8').replace('devDependencies', 'optionalDependencies'));
  }

  const [global, old, pinned] = ['global', 'old', 'pinned'].map((name) => join(scratch, name));
  const script = (folder: string, name: string, body: string) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  };
  script(global, 'node', `exec '${process.execPath}' "$@"`);
  script(global, 'npm', `echo '${global}/pnpm'`);
  script(global, 'pnpm', 'echo "pnpm started"; mkdir node_modules');
  script(old, 'node', 'echo "node is too old" >&2; exit 1');
  script(old, 'npm', 'echo "npm started"');
  script(pinned, 'mise', `shift 6; PATH='${global}':$PATH exec "$@"`);
  const installWith = (folder: string, root: string) => install(root, { PATH: `${folder}:/usr/bin:/bin` });

  const empty = await installWith(pinned, missing);
  assert.match(empty.output, /pnpm started/);
  assert.match(empty.output, /invented-parser/);
  assert.equal(empty.code, 78);
  assert.deepEqual(await installWith(old, missing), { code: 1, output: 'node is too old\n' });
  const none = checkout('none', {}, { [LINTER]: '1.0.0' });
  for (const root of [none, optional]) assert.equal((await install(root)).code, 0);
  for (const root of [complete, none, optional]) {
    assert.deepEqual(await installWith(global, root), { code: 0, output: '' });
  }
});

test('a push replaces a server that runs with other packages, but not for another development tool', async (t) => {
  const { checkout, install, push, serverPid } = await setUp(t);
  const roots = [
    checkout('one', { [PARSER]: '1.0.0' }, { [LINTER]: '1.0.0' }),
    checkout('other-tool', { [PARSER]: '1.0.0' }, { [LINTER]: '2.0.0' }),
    checkout('other-package', { [PARSER]: '2.0.0' }, { [LINTER]: '2.0.0' }),
  ];
  const pids: number[] = [];
  for (const root of roots) {
    assert.equal((await install(root)).code, 0);
    const { code, output } = await push(root, 'desk');
    assert.equal(code, 0, output);
    pids.push(await serverPid());
  }
  assert.equal(pids[1], pids[0]);
  assert.notEqual(pids[2], pids[0]);
});

test('a failed page build keeps the packages, the last page and its server until a repair', async (t) => {
  const { checkout, install, cli, push, serverPid, pageStatus, serverUrl } = await setUp(t);
  const root = checkout('pages', { [PARSER]: '1.0.0' });
  const build = () => realpathSync(join(root, 'dist/current'));
  const source = join(root, 'agent-pages/web/shared/render.tsx');
  const good = readFileSync(source, 'utf8');
  assert.equal((await install(root)).code, 0);
  assert.equal((await push(root, 'desk')).code, 0);
  const old = build();
  const css = join(root, 'agent-pages/web/shared/base.css');
  const page = serverUrl() + 't/shop/';
  const sheet = async () => new URL((await (await fetch(page)).text()).match(/rel="stylesheet"[^>]+href="([^"]+)"/)![1], page).href;
  const original = await sheet();
  const pid = await serverPid();
  const marker = join(root, 'node_modules/marker');
  writeFileSync(marker, '');
  writeFileSync(source, 'export const broken = ;');
  const failed = await install(root);
  assert.notEqual(failed.code, 0);
  assert.match(failed.output, /render\.tsx/);
  assert.equal(build(), old);
  assert.ok(existsSync(marker));
  assert.equal((await cli(root, '--help')).code, 78);
  assert.equal(await serverPid(), pid);
  assert.equal(await pageStatus(), 200);
  writeFileSync(source, good);
  assert.equal((await cli(root, '--help')).code, 0);
  writeFileSync(css, readFileSync(css, 'utf8') + '\nbody { margin: 1px; }');
  assert.equal((await install(root)).code, 0);
  assert.notEqual(build(), old);
  assert.notEqual(await sheet(), original);
  assert.equal((await fetch(original)).status, 200);
  assert.ok(existsSync(join(old, 'index.html')));
  assert.equal((await push(root, 'desk')).code, 0);
  assert.equal(await serverPid(), pid);
});

test('the server check refuses missing and stale pages before a handover', async (t) => {
  const { checkout, install, run } = await setUp(t);
  const root = checkout('pages', {});
  const check = async () => (await run(process.execPath, [join(root, 'agent-pages/serve.ts'), '--check'])).code;
  assert.notEqual(await check(), 0);
  assert.equal((await install(root)).code, 0);
  assert.equal(await check(), 0);
  writeFileSync(join(root, 'agent-pages/web/index.html'), '');
  assert.notEqual(await check(), 0);
});

test('page edits and reverts work offline with the same packages', async (t) => {
  const { checkout, install } = await setUp(t);
  const root = checkout('pages', {}, { [LINTER]: '1.0.0' });
  assert.equal((await install(root)).code, 0);
  const old = realpathSync(join(root, 'dist/current'));
  const marker = join(root, 'node_modules/marker');
  writeFileSync(marker, '');
  const css = join(root, 'agent-pages/web/shared/base.css');
  const original = readFileSync(css, 'utf8');
  const offline = async () => {
    const result = await install(root, { npm_config_registry: 'http://127.0.0.1:9/' });
    assert.equal(result.code, 0, result.output);
    assert.ok(existsSync(marker));
  };
  writeFileSync(css, original + '\nbody { margin: 1px; }');
  await offline();
  assert.notEqual(realpathSync(join(root, 'dist/current')), old);
  rmSync(join(root, 'node_modules', LINTER));
  writeFileSync(css, original);
  await offline();
  assert.equal(realpathSync(join(root, 'dist/current')), old);
  writeFileSync(css, original + '\nbody { margin: 2px; }');
  assert.equal((await install(root)).code, 0);
  assert.equal(installedVersion(root, LINTER), '1.0.0');
});

test('the guard ignores Finder and editor files and detects a truncated asset', async (t) => {
  const { checkout, install, cli } = await setUp(t);
  const root = checkout('pages', {});
  assert.equal((await install(root)).code, 0);
  writeFileSync(join(root, 'agent-pages/web/.DS_Store'), '');
  symlinkSync('nobody@nowhere', join(root, 'agent-pages/web/shared/.#ui.js'));
  assert.equal((await cli(root, '--help')).code, 0);
  const assets = join(root, 'dist/current/assets');
  const file = join(assets, readdirSync(assets)[0]);
  const original = readFileSync(file);
  writeFileSync(file, original.subarray(0, 1));
  assert.equal((await cli(root, '--help')).code, 78);
  assert.equal((await install(root)).code, 0);
  assert.deepEqual(readFileSync(file), original);
});

test('the build tracks shared modules and locked browser packages', async (t) => {
  const { checkout, lock } = await setUp(t);
  const root = checkout('pages', {}, { react: '1.0.0' });
  const { buildId } = await import(join(root, 'agent-pages/installed.ts'));
  const id = buildId();
  for (const name of ['answer', 'blank', 'message', 'new-ticket', 'settings', 'ea/ticket-state']) {
    const file = join(root, 'agent-pages', name + '.mjs');
    const original = readFileSync(file);
    writeFileSync(file, '');
    assert.notEqual(buildId(), id, name);
    writeFileSync(file, original);
  }
  lock(root, {}, { react: '2.0.0' });
  assert.notEqual(buildId(), id);
});

test('a change during a staged build leaves both live packages and pages in place', async (t) => {
  const { checkout, install, lock } = await setUp(t);
  const root = checkout('pages', { [PARSER]: '1.0.0' });
  assert.equal((await install(root)).code, 0);
  const old = realpathSync(join(root, 'dist/current'));
  lock(root, { [PARSER]: '2.0.0' });
  const script = join(root, 'agent-pages/build.ts');
  writeFileSync(script, readFileSync(script, 'utf8') + `
    if (import.meta.dirname.endsWith('node_modules.new/agent-pages')) {
      writeFileSync(join(import.meta.dirname, '../../agent-pages/web/index.html'), 'changed');
    }
  `);
  assert.notEqual((await install(root)).code, 0);
  assert.equal(installedVersion(root), '1.0.0');
  assert.equal(realpathSync(join(root, 'dist/current')), old);
});
