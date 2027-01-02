import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildId, buildInputs, canBuild, complete, currentBuild, dist, entries, missingPackages } from './installed.ts';

function place(source: string, target: string) {
  try {
    renameSync(source, target);
  } catch (error) {
    if (!existsSync(target)) throw error;
    if (!complete(target)) cpSync(source, target, { recursive: true });
  }
}

export async function buildPages(folder: string) {
  const inputs = buildInputs();
  const id = buildId(inputs);
  const root = join(import.meta.dirname, 'web');
  mkdirSync(folder, { recursive: true });
  for (const name of readdirSync(folder)) {
    const pid = name.match(/^\.build-(\d+)-/);
    if (!pid) continue;
    try {
      process.kill(Number(pid[1]), 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') rmSync(join(folder, name), { recursive: true, force: true });
    }
  }
  const { build } = await import('vite-plus');
  const stage = mkdtempSync(join(folder, `.build-${process.pid}-`));
  try {
    await build({
      plugins: [{
        name: 'check-page-inputs',
        generateBundle() {
          for (const file of this.getModuleIds()) {
            if (!file.startsWith(import.meta.dirname + '/')) continue;
            const name = file.slice(import.meta.dirname.length + 1).split('?')[0];
            if (!inputs.includes(name)) throw new Error(`Include ${name} in buildInputs before building the pages.`);
          }
        },
      }],
      root, configFile: false, publicDir: false, base: './', logLevel: 'warn',
      build: {
        target: 'esnext', cssMinify: false, emptyOutDir: true, outDir: stage, modulePreload: { polyfill: false },
        rolldownOptions: { input: entries.map((file) => join(root, file)) },
      },
    });
    if (id !== buildId()) throw new Error('The page sources changed during the build.');
    const files = [...entries, ...readdirSync(join(stage, 'assets')).map((name) => 'assets/' + name)];
    const sizes = Object.fromEntries(files.map((file) => [file, statSync(join(stage, file)).size]));
    writeFileSync(join(stage, 'files.json'), JSON.stringify(sizes));
    if (!complete(stage)) throw new Error('The page build is incomplete.');
    place(stage, join(folder, id));
    publish(folder, id);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

function publish(folder: string, id: string) {
  const previous = currentBuild(folder);
  if (previous === id) return;
  const link = join(folder, `.current-${process.pid}`);
  rmSync(link, { force: true });
  symlinkSync(id, link);
  renameSync(link, join(folder, 'current'));
  for (const name of readdirSync(folder)) {
    if (/^[a-f0-9]{12}$/.test(name) && name !== id && name !== previous) {
      try {
        rmSync(join(folder, name), { recursive: true, force: true });
      } catch (error) {
        console.warn('Could not remove the previous build', name, error);
      }
    }
  }
}

if (import.meta.main) {
  const folder = dist();
  if (process.argv[2] === '--reuse') {
    if (missingPackages().size) process.exit(78);
    const id = buildId();
    if (complete(join(folder, id))) publish(folder, id);
    else if (canBuild() && await import('vite-plus').then(() => true, () => false)) await buildPages(folder);
    else process.exit(78);
  } else if (process.argv[2] === '--publish') {
    const stage = process.argv[3];
    const id = buildId();
    if (currentBuild(stage) !== id || missingPackages().size) throw new Error('The checkout changed during the install.');
    mkdirSync(folder, { recursive: true });
    place(join(stage, id), join(folder, id));
    publish(folder, id);
  } else {
    await buildPages(folder);
  }
}
