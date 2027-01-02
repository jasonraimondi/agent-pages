import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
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
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/default/v1/logs`, arrived };
}
