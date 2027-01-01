import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from '@effect/vitest';
import { Caller, writeHandover } from '../../ea/handover.ts';
import { writeJson } from '../../store.ts';
import { tenantKey } from '../../tenant.ts';
import { choose, Pulls } from './pulls.ts';
import { recordChecks, claimChecks, checkNotes } from './news.ts';
it('settles drafts, groups two, remembers results and rechecks the card and switch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'checks-'));
  vi.stubEnv('AGENT_PAGES_HOME', dir);
  try {
    const tenant = '/projects/shop';
    const me = new Caller(process.pid);
    const links = [1, 2].map((n) => 'https://github.com/o/r/pull/' + n);
    mkdirSync(join(dir, 'briefs'));
    const brief = (status = 'on-track') =>
      writeJson(join(dir, 'briefs', '1.json'), {
        workstreams: [{ id: 'card', status, sources: links.map((url) => ({ url })), tasks: [] }],
      });
    brief();
    choose(tenantKey(tenant), true);
    const p = {
      state: 'OPEN' as const,
      mine: true,
      draft: true,
      passed: 1,
      running: 0,
      failed: 0,
      skipped: 0,
      commit: 'a'.repeat(40),
    };
    const seen = new Pulls(async () => links.map(() => ({ ...p })));
    let now = Date.now();
    const look = async () => {
      seen.ask(links, () => {}, true);
      await seen.flush(now);
      recordChecks(dir, tenant, seen);
      now += 60000;
    };
    const take = () => claimChecks(dir, tenant, me)?.news.map((n) => n.result);
    await look();
    expect(take()).toBeUndefined();
    await look();
    expect(take()).toEqual(['green', 'green']);
    expect(checkNotes(dir, tenant).join(' ')).toContain(p.commit);
    await look();
    expect(take()).toBeUndefined();
    p.failed = 1;
    await look();
    expect(take()).toBeUndefined();
    await look();
    expect(take()).toEqual(['failed', 'failed']);
    p.failed = 0;
    await look();
    await look();
    expect(take()).toBeUndefined();
    p.commit = 'b'.repeat(40);
    p.mine = false;
    await look();
    await look();
    expect(take()).toBeUndefined();
    p.mine = true;
    await look();
    brief('done');
    expect(take()).toBeUndefined();
    brief();
    choose(tenantKey(tenant), false);
    expect(take()).toBeUndefined();
    choose(tenantKey(tenant), true);
    expect(take()).toEqual(['green', 'green']);
    p.commit = 'c'.repeat(40);
    await look();
    await look();
    const at = new Date().toISOString();
    writeHandover(dir, {
      h: 1,
      from: { pid: process.pid, at, terminal: 't5' },
      own: true,
      tokens: 250000,
      askedAt: at,
    });
    expect(take()).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(['news.json', 'news.told.json', 'old'])(
  'recovers from %s without losing current results',
  async (file) => {
    const dir = mkdtempSync(join(tmpdir(), 'checks-'));
    vi.stubEnv('AGENT_PAGES_HOME', dir);
    try {
      const tenant = '/projects/shop';
      const url = 'https://github.com/o/r/pull/7';
      choose(tenantKey(tenant), true);
      writeJson(join(dir, 'briefs', '1.json'), {
        workstreams: [{ id: 'a', status: 'on-track', sources: [{ url }], tasks: [] }],
      });
      const me = new Caller(process.pid);
      const seen = new Pulls(async () => [
        {
          state: 'OPEN',
          mine: true,
          draft: false,
          commit: 'a'.repeat(40),
          passed: 1,
          running: 0,
          failed: 0,
          skipped: 0,
        },
      ]);
      const now = Date.now();
      for (const at of [now - 60000, now]) {
        seen.ask([url], () => {});
        await seen.flush(at);
      }
      if (file === 'old') {
        recordChecks(dir, tenant, seen);
        vi.spyOn(Date, 'now').mockReturnValue(now + 600001);
        expect(claimChecks(dir, tenant, me)).toBeNull();
        expect(checkNotes(dir, tenant).join(' ')).toContain(new Date(now).toISOString());
      } else {
        writeJson(join(dir, file), { bad: true });
        expect(checkNotes(dir, tenant)).toHaveLength(0);
        recordChecks(dir, tenant, seen);
        expect(claimChecks(dir, tenant, me)?.news).toHaveLength(1);
        expect(claimChecks(dir, tenant, me)).toBeNull();
      }
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
