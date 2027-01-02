import { it, expect, vi } from '@effect/vitest';
import { Pulls, pulls, lines, readPulls, urls, words, counts } from './pulls.ts';
const url = 'https://github.com/o/r/pull/7';
const green = {
  state: 'OPEN' as const,
  draft: false,
  mine: true,
  commit: 'a'.repeat(40),
  passed: 6,
  failed: 0,
  running: 0,
  skipped: 0,
};
it('takes only exact pull links once', () => {
  expect(
    urls({
      tasks: [
        { url, state: 'todo' },
        { url: url + '2', state: 'dropped' },
      ],
      sources: [
        url,
        url + '/files',
        url + '#x',
        url + '")',
        url.replace('github', 'other'),
        url.replace('/o/', '/o"/'),
      ].map((url) => ({ url })),
    }),
  ).toEqual([url]);
});
it('treats unknown checks as running', () => {
  expect(
    counts(
      [
        'ERROR',
        'CANCELLED',
        'FAILURE',
        'TIMED_OUT',
        'ACTION_REQUIRED',
        'STARTUP_FAILURE',
        'NEUTRAL',
        'SKIPPED',
        'SUCCESS',
        'NEW',
      ].map((state) => ({ state, count: 1 })),
    ),
  ).toEqual({ failed: 6, passed: 1, skipped: 2, running: 1 });
});
it.each([
  [{ passed: 4, running: 2 }, 'Open, 2 of 6 checks still run'],
  [{ failed: 1, running: 2 }, 'Open, 1 check failed, 2 still run'],
  [{ passed: 5, failed: 1 }, 'Open, 1 of 6 checks failed'],
  [{ settled: false, passed: 3 }, 'Open, 3 checks green so far'],
  [{}, 'Open, all 6 checks green'],
  [{ passed: 5, skipped: 1 }, 'Open, 5 checks green, 1 skipped'],
  [{ passed: 0 }, 'Open, no checks'],
  [{ draft: true }, 'Draft, all 6 checks green'],
  [{ state: 'MERGED' as const }, 'Merged, all 6 checks green'],
  [{ state: 'MERGED' as const, failed: 1, passed: 5 }, 'Merged, 1 of 6 checks failed'],
  [{ state: 'CLOSED' as const }, 'Closed without merge'],
] as const)('describes %j', (change, line) => {
  expect(words({ ...green, settled: true, ...change }, true, false).text).toBe(line);
});
it('warns only for a fresh contradiction on a finished card', () => {
  const pull = { ...green, settled: true };
  expect(words(pull, true, false).warning).toContain('not merged');
  expect(words(pull, false, false).warning).toBe('');
  expect(words(pull, true, true).warning).toBe('');
  expect(words({ ...pull, state: 'MERGED' }, true, false).warning).toBe('');
  expect(words({ ...pull, state: 'CLOSED' }, true, false).warning).toContain('closed');
});
it('batches desks, settles after a minute and retains merged checks', async () => {
  const read = vi.fn(async (links: string[]) =>
    links.map(() => ({ ...green, state: 'MERGED' as const })),
  );
  const pulls = new Pulls(read);
  await pulls.flush(0);
  expect(read).not.toHaveBeenCalled();
  pulls.ask([url], () => {});
  pulls.ask([url, url + '2'], () => {});
  await pulls.flush(1);
  expect(read).toHaveBeenCalledWith([url, url + '2']);
  for (const at of [54000, 60001, 900000]) {
    pulls.ask([url], () => {});
    await pulls.flush(at);
  }
  expect(read).toHaveBeenCalledTimes(2);
  expect(pulls.get(url)?.pull?.settled).toBe(true);
});
it('keeps good results on exit 1 and strips credentials', async () => {
  vi.stubEnv('GH_TOKEN', 'must-stay-out');
  try {
    const result = await readPulls([url, url + '2'], './tests/fake-gh.mts');
    expect(result).toEqual([green, null]);
  } finally {
    vi.unstubAllEnvs();
  }
});
it.each([
  ['/missing/program', 'missing'],
  ['./tests/fake-gh.mts', 'login'],
  ['./tests/fake-gh.mts', 'offline'],
])('handles %s %s', async (program, fault) => {
  const timeout = fault === 'offline' ? 500 : undefined;
  expect(await readPulls([url + (fault === 'login' ? '3' : '4')], program, timeout)).toBe(fault);
});

it.each(['75', '76', '77', '78'])('isolates bad PR %s from the rest of a batch', async (n) => {
  expect(await readPulls([url, url.slice(0, -1) + n], './tests/fake-gh.mts')).toEqual([
    green,
    null,
  ]);
});
it('retries an unreadable pull on the next minute', async () => {
  const read = vi.fn(async () => [null]);
  const cache = new Pulls(read);
  for (const now of [0, 60000]) {
    cache.ask([url], () => {});
    await cache.flush(now);
  }
  expect(read).toHaveBeenCalledTimes(2);
});
it('settles at 55 seconds, then waits five minutes', async () => {
  const read = vi.fn(async () => [green]);
  const cache = new Pulls(read);
  const look = async (now: number, open = false) => {
    cache.ask([url], () => {}, open);
    await cache.flush(now);
  };
  await look(0);
  await look(54999);
  expect(read).toHaveBeenCalledTimes(1);
  await look(55000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(cache.get(url)?.pull?.settled).toBe(true);
  await look(354999);
  expect(read).toHaveBeenCalledTimes(2);
  await look(355000);
  expect(read).toHaveBeenCalledTimes(3);
  await look(415000, true);
  expect(read).toHaveBeenCalledTimes(4);
});
it('backs off for two, four, eight and fifteen minutes before retrying', async () => {
  const read = vi.fn(async () => 'offline' as const);
  const cache = new Pulls(read);
  const look = async (now: number) => {
    cache.ask([url], () => {});
    await cache.flush(now);
  };
  await look(0);
  for (const [i, minute] of [2, 6, 14, 29, 44].entries()) {
    await look(minute * 60000 - 1);
    expect(read).toHaveBeenCalledTimes(i + 1);
    await look(minute * 60000);
    expect(read).toHaveBeenCalledTimes(i + 2);
  }
});
it('keeps settled merges grouped, failures visible and dates only changing states', () => {
  const merged = { ...green, state: 'MERGED' as const, settled: true };
  const get = vi.spyOn(pulls, 'get').mockImplementation((link) => ({
    at: link === 'fresh' ? 900000 : 0,
    since: 0,
    pull:
      link === 'old' || link === 'fresh'
        ? { ...green, settled: true }
        : link === 'bad'
          ? { ...merged, failed: 1 }
          : merged,
  }));
  try {
    const kept = lines(['1', '2', 'bad'], true, 960000);
    expect(kept.rows.map((r) => r.text)).toEqual([
      'Merged, 1 of 7 checks failed',
      '2 merged, all checks green',
    ]);
    expect(kept.rows[0].warning).toContain('1 check failed');
    expect(kept.time).toBe('From GitHub');
    expect(lines(['1', 'fresh'], true, 960000).time).toBe('From GitHub, 1 min ago');
    expect(lines(['old'], true, 960000).rows[0]).toMatchObject({
      text: 'was Open, all 6 checks green',
      warning: '',
    });
  } finally {
    get.mockRestore();
  }
});

it('joins a read already in flight and notifies the second desk too', async () => {
  const reply = Promise.withResolvers<(typeof green)[]>();
  const read = vi.fn(() => reply.promise);
  const cache = new Pulls(read);
  const first = vi.fn(),
    second = vi.fn();
  cache.ask([url], first);
  const done = cache.flush();
  cache.ask([url], second);
  reply.resolve([green]);
  await done;
  expect(read).toHaveBeenCalledTimes(1);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
});
