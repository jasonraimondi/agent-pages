import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, assert, beforeEach, expect, it, vi } from 'vite-plus/test';
import type { Use } from './features.ts';
import { Telemetry } from './telemetry.ts';

const SIGN_IN = 'Basic bWFyaWdvbGQ6bzJvaV9GQUtF';
const use: Use = { feature: 'page.brief', outcome: 'ok', ms: 3, at: 1_800_000_000_000 };
const inTime = { timeout: 15_000 };
const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
let folder = '';
let status = 200;
const arrived: (string | undefined)[] = [];
/** The number of records in each request. */
const sizes: number[] = [];
const store = createServer(async (req, res) => {
  const sent = JSON.parse(Buffer.concat(await req.toArray()).toString());
  arrived.push(req.headers.authorization);
  sizes.push(sent.resourceLogs[0].scopeLogs[0].logRecords.length);
  res.writeHead(status).end(SIGN_IN);
});

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'telemetry-'));
  const program = join(folder, 'secret');
  writeFileSync(program, `#!/bin/sh\necho '${SIGN_IN}'; echo '${SIGN_IN}' >&2\n`, { mode: 0o755 });
  vi.stubEnv('AGENT_PAGES_HOME', folder);
  vi.stubEnv('AGENT_PAGES_TELEMETRY_SECRET', program);
  await new Promise<void>((done) => {
    store.listen(0, '127.0.0.1', done);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  store.closeAllConnections();
  store.close();
  arrived.length = 0;
  sizes.length = 0;
  status = 200;
  rmSync(folder, { recursive: true });
});

const address = () => `http://127.0.0.1:${(store.address() as AddressInfo).port}/api/shop`;

it('a server that starts again goes on by itself, without a press', async () => {
  new Telemetry().choose({ on: true, address: address() });
  const next = new Telemetry({ everyMs: 10 });
  assert.deepEqual([next.view().on, next.view().address], [true, address()]);
  next.record(use);
  await vi.waitFor(() => assert.deepEqual(arrived, [SIGN_IN]), inTime);
  next.choose({ on: false });
  assert.isFalse(new Telemetry().view().on);
});

it('a file that holds no address that a page could set counts as off', () => {
  const broken = [
    '{',
    '[]',
    '{"on":true}',
    '{"on":true,"address":"https://robin:lantern@a.example/api/x"}',
  ];
  for (const text of broken) {
    writeFileSync(join(folder, 'telemetry.json'), text);
    assert.isFalse(new Telemetry().view().on, text);
  }
});

it('keeps no more than a thousand uses while the sign-in is not there', async () => {
  const release = join(folder, 'release');
  const slow = join(folder, 'slow');
  writeFileSync(
    slow,
    `#!/bin/sh\nwhile [ ! -e '${release}' ]; do /bin/sleep 0.02; done\necho '${SIGN_IN}'\n`,
    { mode: 0o755 },
  );
  vi.stubEnv('AGENT_PAGES_TELEMETRY_SECRET', slow);
  const telemetry = new Telemetry({ everyMs: 10 });
  telemetry.choose({ on: true, address: address() });
  for (let i = 0; i < 1_500; i++) telemetry.record(use);
  writeFileSync(release, '');
  await vi.waitFor(() => assert.isNotEmpty(sizes), inTime);
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(
    sizes.reduce((sum, size) => sum + size, 0),
    1_000,
  );
  telemetry.choose({ on: false });
});

it('writes nothing of the sign-in or the address into the log, whatever goes wrong', async () => {
  const written = methods.map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
  const streams = [process.stdout, process.stderr].map((stream) => vi.spyOn(stream, 'write'));
  for (const [answer, kind] of [
    [401, 'refused'],
    [500, 'failed'],
  ] as const) {
    status = answer;
    const telemetry = new Telemetry({ everyMs: 10 });
    telemetry.choose({ on: true, address: address() });
    telemetry.record(use);
    await vi.waitFor(() => assert.equal(telemetry.view().delivery?.kind, kind), inTime);
    telemetry.choose({ on: false });
  }
  assert.isNotEmpty(arrived);
  for (const spy of written) expect(spy).not.toHaveBeenCalled();
  const printed = streams.flatMap(({ mock }) => mock.calls.map(([chunk]) => String(chunk)));
  assert.notMatch(printed.join(''), /bWFyaWdv|api\/shop/);
});
