import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { questions, startPages } from './page-harness.mts';

/** Sends each part as it stands, with a pause between two, and gives all that the server sends until it closes the connection. */
async function rawAnswer(port: string, parts: string[], pause = 0): Promise<string> {
  const socket = connect(Number(port), '127.0.0.1');
  const sent = (async () => {
    for (const [i, part] of parts.entries()) {
      if (i > 0) await sleep(pause);
      socket.write(part);
    }
  })();
  let received = '';
  for await (const chunk of socket) received += chunk;
  await sent;
  return received;
}

test('a request with an odd host or path is refused before any page, and one that a browser can send is not', async (t) => {
  const { port, pathname } = new URL(await (await startPages(t)).round('first', questions('one')));
  const [, token] = pathname.split('/');
  const ping = `/${token}/api/ping`;
  const host = `Host: 127.0.0.1:${port}\r\n`;
  const last = 'Connection: close\r\n\r\n';

  for (const [odd, request] of Object.entries({
    'HTTP/1.0 without a host': `GET ${ping} HTTP/1.0\r\n\r\n`,
    'an empty host': `GET ${ping} HTTP/1.1\r\nHost:\r\n${last}`,
    'a host with a slash': `GET ${ping} HTTP/1.1\r\nHost: a/b\r\n${last}`,
    'encoded dot segments': `GET /x/%2e%2e${ping} HTTP/1.1\r\n${host}${last}`,
    'a backslash in the path': `GET /${token}\\api\\ping HTTP/1.1\r\n${host}${last}`,
  })) {
    const [head, body] = (await rawAnswer(port, [request])).split(/\r\n\r\n(.*)/s);
    assert.match(head, /^HTTP\/1\.1 400 /, odd);
    assert.doesNotMatch(body, /version/, odd);
  }

  for (const [usual, request] of Object.entries({
    'a host name of a proxy': `GET ${ping} HTTP/1.1\r\nHost: pages.example\r\n${last}`,
    'a host name with an underscore and a port': `GET ${ping} HTTP/1.1\r\nHost: my_mac.local:7420\r\n${last}`,
    'an IPv6 host': `GET ${ping} HTTP/1.1\r\nHost: [::1]:${port}\r\n${last}`,
    'a backslash in the query': `GET ${ping}?q=a\\b|%zz HTTP/1.1\r\n${host}${last}`,
  })) assert.match(await rawAnswer(port, [request]), /^HTTP\/1\.1 200 [^]*"version"/, usual);
});

test('a slow upload to a path that reads none keeps its connection for the next request', async (t) => {
  const { port } = new URL(await (await startPages(t)).round('first', questions('one')));
  const host = `Host: 127.0.0.1:${port}\r\n`;
  const upload = `POST /nothing-here HTTP/1.1\r\n${host}Content-Length: 4\r\n\r\nab`;
  const next = `cdGET /nothing-here HTTP/1.1\r\n${host}Connection: close\r\n\r\n`;
  const answers = await rawAnswer(port, [upload, next], 1_000);
  assert.equal(answers.match(/HTTP\/1\.1 404 /g)?.length, 2, answers);
});
