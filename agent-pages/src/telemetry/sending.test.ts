import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, assert, expect, it, vi } from 'vite-plus/test';
import type { Use } from './features.ts';
import { type Answer, sendUses } from './sending.ts';

const use: Use = { feature: 'page.brief', outcome: 'ok', ms: 3, at: 1_800_000_000_000 };
const closing: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const close of closing.splice(0)) close();
});

/** Tells for each request how long its connection stayed open. */
async function storeThat(answers: (res: ServerResponse) => void) {
  const open: Promise<number>[] = [];
  const server = createServer((_, res) => {
    const began = performance.now();
    open.push(
      new Promise((done) => {
        res.once('close', () => done(performance.now() - began));
      }),
    );
    answers(res);
  });
  await new Promise<void>((done) => {
    server.listen(0, '127.0.0.1', done);
  });
  closing.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { open, url: `http://127.0.0.1:${port}/` };
}

for (const [name, answers] of Object.entries<(res: ServerResponse) => void>({
  'says nothing': () => {},
  'stops in the middle of its answer': (res) => res.writeHead(200).write('{'),
})) {
  it(`leaves a store after 5 seconds that ${name}`, async () => {
    const { open, url } = await storeThat(answers);
    sendUses(url, { everyMs: 10 }).push(use);
    await vi.waitFor(() => assert.equal(open.length, 1));
    const ms = await open[0];
    assert.ok(ms > 2_000 && ms < 15_000, String(ms));
  });
}

it('follows no redirect', async () => {
  const other = await storeThat((res) => res.end('{}'));
  const { open, url } = await storeThat((res) => res.writeHead(307, { location: other.url }).end());
  sendUses(url, { everyMs: 10 }).push(use);
  await vi.waitFor(() => assert.equal(open.length, 1));
  await new Promise((done) => setTimeout(done, 500));
  assert.deepEqual([open.length, other.open.length], [1, 0]);
});

it('begins no request and tells of no answer after its end', async () => {
  const { open, url } = await storeThat((res) => res.end('{}'));
  const answers: Answer[] = [];
  const { push, end } = sendUses(url, { everyMs: 300, onAnswer: (answer) => answers.push(answer) });
  push(use);
  await new Promise((done) => setTimeout(done, 50));
  end();
  push(use);
  await new Promise((done) => setTimeout(done, 800));
  assert.deepEqual([open.length, answers], [0, []]);
});

it('writes nothing of a store that refuses or complains into the log', async () => {
  const written = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
    vi.spyOn(console, name).mockImplementation(() => {}),
  );
  const refuses = await storeThat((res) => res.writeHead(401).end('no'));
  const complains = await storeThat((res) =>
    res.end('{"partialSuccess":{"rejectedLogRecords":"1","errorMessage":"no"}}'),
  );
  for (const store of [refuses, complains]) sendUses(store.url, { everyMs: 10 }).push(use);
  await vi.waitFor(() => assert.deepEqual([refuses.open.length, complains.open.length], [1, 1]));
  await new Promise((done) => setTimeout(done, 300));
  for (const spy of written) expect(spy).not.toHaveBeenCalled();
});
