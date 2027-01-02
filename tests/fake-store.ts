import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';

export type Arrived = { path: string; headers: IncomingHttpHeaders; body: string };

/** A store that keeps what arrives as it arrives, and answers with `reply`. */
export async function fakeStore(t: TestContext, reply: (res: ServerResponse) => void = (res) => res.writeHead(200, { 'content-type': 'application/json' }).end('{}')) {
  const arrived: Arrived[] = [];
  const server = createServer(async (req, res) => {
    const body = Buffer.concat(await req.toArray()).toString();
    arrived.push({ path: `${req.method} ${req.url}`, headers: req.headers, body });
    reply(res);
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/default`, arrived };
}

/** What the 1Password of a test holds: `marigold:o2oi_FAKE` as a header. */
export const SIGN_IN = 'Basic bWFyaWdvbGQ6bzJvaV9GQUtF';

/** A 1Password for one test. A server with `env` gets the sign-in from it. It hangs while `lock()` holds. */
export function fakeSignIn(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'sign-in-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const [program, saved, calls, locked] = ['secret', 'sign-in', 'calls', 'locked'].map((name) => join(folder, name));
  writeFileSync(saved, `${SIGN_IN}\n`);
  writeFileSync(program, `#!/bin/sh
echo "$*" >> '${calls}'
while [ -e '${locked}' ]; do /bin/sleep 0.05; done
exec /bin/cat '${saved}'
`, { mode: 0o755 });
  return {
    env: { AGENT_PAGES_TELEMETRY_SECRET: program },
    set: (signIn: string | null) => (signIn === null ? rmSync(saved) : writeFileSync(saved, signIn)),
    lock: () => writeFileSync(locked, ''),
    unlock: () => rmSync(locked, { force: true }),
    /** The arguments of each run so far. */
    reads: () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []),
  };
}
