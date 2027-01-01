import { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from '@effect/vitest';
import { waitingForChecks } from '../../ea/server.ts';
import { dirId, writeJson } from '../../store.ts';
import { tenantKey } from '../../tenant.ts';
import { choose, pulls } from './pulls.ts';
import { checkNotes } from './news.ts';

it('without a tab only the newest live enabled desk asks and records checks', async () => {
  const home = mkdtempSync(join(tmpdir(), 'wait-pulls-'));
  vi.stubEnv('HOME', home);
  vi.stubEnv('AGENT_PAGES_HOME', home);
  vi.stubEnv('AGENT_PAGES_GH', './tests/fake-gh.mts');
  try {
    const log = join(home, 'fake-gh.calls');
    writeFileSync(log, '');
    const tenant = '/projects/shop';
    const url = 'https://github.com/o/r/pull/7';
    const dir = join(home, 'desk'),
      old = join(home, 'older');
    mkdirSync(dir);
    mkdirSync(old);
    const desk = (dir: string) => ({ dir, tenant });
    writeJson(join(home, 'desks.json'), { [dirId(old)]: desk(old), [dirId(dir)]: desk(dir) });
    const brief = (dir: string, status = 'on-track') =>
      writeJson(join(dir, 'briefs', status === 'done' ? '2.json' : '1.json'), {
        workstreams: [{ id: 'a', status, sources: [{ url }], tasks: [] }],
      });
    brief(old);
    brief(dir);
    const wait = (dir: string) =>
      writeJson(join(home, 'waiters', dirId(dir), process.pid + '.json'), {
        startedAt: new Date().toISOString(),
      });
    const tabs = { send: vi.fn() };
    const look = async () => {
      waitingForChecks(tabs);
      await pulls.flush();
      return readFileSync(log, 'utf8').split('\n').filter(Boolean).length;
    };
    wait(old);
    choose(tenantKey(tenant), true);
    expect(await look()).toBe(0);
    wait(dir);
    choose(tenantKey(tenant), false);
    expect(await look()).toBe(0);
    choose(tenantKey(tenant), true);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    expect(await look()).toBe(1);
    expect(checkNotes(dir, tenant).lines).toHaveLength(0);
    clock.mockReturnValue(now + 60000);
    expect(await look()).toBe(2);
    expect(checkNotes(dir, tenant).lines).toHaveLength(1);
    clock.mockReturnValue(now + 120000);
    expect(await look()).toBe(2);
    brief(dir, 'done');
    expect(await look()).toBe(3);
    expect(checkNotes(dir, tenant).lines).toHaveLength(0);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});
