import { it, expect, vi } from '@effect/vitest';
import { Pulls, readPulls, urls, words, counts } from './pulls.ts';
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
  for (const at of [60000, 60001, 900000]) {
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
  expect(await readPulls([url + (fault === 'login' ? '3' : '4')], program, 500)).toBe(fault);
});
