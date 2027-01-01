import { execFileSync } from 'node:child_process';
import fs, {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  existsSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, assert, beforeAll, it } from '@effect/vitest';
import { allRounds, claimRound, grillPage } from '../../grill/server.mts';
import type { HttpError } from '../../http.mts';
import type { Site } from '../../server.mts';
import { dirId } from '../../store.mts';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rounds-')));
process.env.AGENT_PAGES_HOME = join(scratch, 'home');

const site = {
  tabs: { send() {}, linksChanged() {}, notify() {} },
  base: '/',
  related: () => [],
  addressOf: () => ({}),
} as unknown as Site;

const server = createServer((req, res) => {
  const { pathname, searchParams: query } = new URL(req.url!, 'http://localhost');
  grillPage
    .handle({ req, res, path: pathname.slice(1), query, tenant: null, site })
    .catch((err: HttpError) => res.writeHead(err.status ?? 500).end(err.message));
});
let root = '';
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => {
  server.close();
  rmSync(scratch, { recursive: true, force: true });
});

const ask = (id: string) => ({
  questions: [
    { id, question: `${id}?`, options: [{ label: 'Yes', recommended: true }, { label: 'No' }] },
  ],
  settled: [{ id: `${id}-settled`, decision: 'Use one oven' }],
});

let grills = 0;

function newGrill() {
  const dir = join(scratch, `grill-${++grills}`);
  const post = async (path: string, body: object | string) => {
    const res = await fetch(`${root}api/${path}`, {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: res.status, text: await res.text() };
  };
  const push = (id: string) => post('push', { dir, round: ask(id) });
  const act = (path: string, body: object = {}) =>
    post(path, { session: dirId(dir), round: 1, ...body });
  const file = (name: string) => join(dir, 'rounds', name);
  return { dir, post, push, act, file };
}

type Grill = ReturnType<typeof newGrill>;

const KEY = 'key-of-the-submit';
const draft = { id: 'gate', selected: ['No'], notes: 'Not today' };

const states: Record<string, (grill: Grill) => Promise<unknown>> = {
  none: async ({ push, act, file }) => {
    // The session is known, and its round is gone.
    await push('gate');
    await act('abort');
    rmSync(file('1.json'));
  },
  open: ({ push }) => push('gate'),
  submitted: async ({ push, act }) => {
    await push('gate');
    await act('submit', { key: KEY });
  },
  aborted: async ({ push, act }) => {
    await push('gate');
    await act('abort');
  },
  closed: async ({ push, act }) => {
    await push('gate');
    await act('close', { note: 'Said in chat' });
  },
  delivered: async ({ dir, push, act }) => {
    await push('gate');
    await act('submit', { key: KEY });
    claimRound(dir);
  },
};

type Reply = { status: number; text: string };
const events: Record<string, (grill: Grill) => Promise<Reply> | Reply> = {
  push: ({ push }) => push('roof'),
  draft: ({ act }) => act('draft', draft),
  note: ({ act }) => act('round-note', { notes: 'All of it' }),
  veto: ({ act }) => act('veto', { id: 'gate-settled', vetoed: true, reason: '' }),
  upload: ({ dir, post }) =>
    post(
      `attach?${new URLSearchParams({ session: dirId(dir), round: '1', id: 'gate', name: 'a.txt' })}`,
      'text',
    ),
  submit: ({ act }) => act('submit'),
  'submit again': ({ act }) => act('submit', { key: KEY }),
  abort: ({ act }) => act('abort'),
  close: ({ act }) => act('close'),
  claim: ({ dir }) => ({ status: claimRound(dir) ? 200 : 404, text: '' }),
  done: ({ act }) => act('done'),
};

/** Each round as its status, with a star once it is delivered. */
const roundsOf = ({ dir, file }: Grill) =>
  allRounds(dir)
    .map(({ n, status }) => status + (existsSync(file(`${n}.delivered`)) ? '*' : ''))
    .join(', ') || 'none';

it('a round answers each event in each state', { timeout: 30_000 }, async () => {
  const table: Record<string, string> = {};
  for (const [state, reach] of Object.entries(states)) {
    const cells: string[] = [];
    for (const [event, send] of Object.entries(events)) {
      const grill = newGrill();
      await reach(grill);
      const before = roundsOf(grill);
      const { status } = await send(grill);
      const after = roundsOf(grill);
      if (status !== 200) assert.strictEqual(after, before, `${event} changed what it refused`);
      cells.push(`${event} ${status === 200 ? after : status}`);
    }
    table[state] = cells.join(' | ');
  }
  // Abort and close carry no key, so one that is sent again after a lost reply is refused.
  assert.deepStrictEqual(table, {
    none: 'push open | draft 404 | note 404 | veto 404 | upload 404 | submit 404 | submit again 404 | abort 404 | close 404 | claim 404 | done none',
    open: 'push open | draft open | note open | veto open | upload open | submit submitted | submit again submitted | abort aborted | close closed | claim 404 | done 409',
    submitted:
      'push submitted, open | draft 409 | note 409 | veto 409 | upload 409 | submit 409 | submit again submitted | abort 409 | close 409 | claim submitted* | done 409',
    aborted:
      'push aborted, open | draft 409 | note 409 | veto 409 | upload 409 | submit 409 | submit again 409 | abort 409 | close 409 | claim aborted* | done aborted',
    closed:
      'push closed, open | draft 409 | note 409 | veto 409 | upload 409 | submit 409 | submit again 409 | abort 409 | close 409 | claim closed* | done closed',
    delivered:
      'push submitted*, open | draft 409 | note 409 | veto 409 | upload 409 | submit 409 | submit again submitted* | abort 409 | close 409 | claim 404 | done submitted*',
  });
});

it('a round that is refused says why', async () => {
  const { push, act } = newGrill();
  await push('gate');
  await act('abort');
  assert.deepStrictEqual(await act('draft', draft), {
    status: 409,
    text: 'round 1 is already aborted',
  });
  assert.deepStrictEqual(await act('draft', { ...draft, round: 7 }), {
    status: 404,
    text: 'no round 7',
  });
  assert.deepStrictEqual(await act('draft', { ...draft, round: '1' }), {
    status: 400,
    text: '"round" must be a number',
  });
});

it('an upload keeps the answer to its own question', async () => {
  const grill = newGrill();
  const { dir, push, act } = grill;
  await push('gate');
  await act('draft', { ...draft, unclear: true });
  const { status } = await events.upload(grill);
  assert.strictEqual(status, 200);
  const { selected, notes, unclear, attachments } = allRounds(dir)[0].questions[0].draft;
  assert.deepStrictEqual(
    { selected, notes, unclear, files: attachments.length },
    { selected: ['No'], notes: 'Not today', unclear: true, files: 1 },
  );
});

it('a draft with two options on a single choice, or with an unknown one, is refused', async () => {
  const { dir, push, act } = newGrill();
  await push('gate');
  await act('draft', draft);
  assert.deepStrictEqual(await act('draft', { ...draft, selected: ['Yes', 'No'] }), {
    status: 400,
    text: 'this question takes one option',
  });
  assert.deepStrictEqual(await act('draft', { ...draft, selected: ['Maybe'] }), {
    status: 400,
    text: '"selected" must list option labels',
  });
  assert.deepStrictEqual(allRounds(dir)[0].questions[0].draft.selected, ['No']);
});

it('a push joins the round that another server makes after this one saw none', async (t) => {
  const other = newGrill();
  await other.push('gate');
  const { dir, push, file } = newGrill();
  const { mkdirSync } = fs;
  const restore = () => {
    fs.mkdirSync = mkdirSync;
    syncBuiltinESMExports();
  };
  t.onTestFinished(restore);
  // The push makes the folder of the rounds once it has decided to start one.
  fs.mkdirSync = ((path, options) => {
    const made = mkdirSync(path, options);
    if (path === join(dir, 'rounds')) {
      restore();
      copyFileSync(other.file('1.json'), file('1.json'));
    }
    return made;
  }) as typeof mkdirSync;
  syncBuiltinESMExports();
  const { text } = await push('roof');
  assert.deepStrictEqual(JSON.parse(text), { round: 1, appended: true });
  assert.deepStrictEqual(
    allRounds(dir).map(({ questions }) => questions.map(({ id }) => id)),
    [['gate', 'roof']],
  );
});

it('a push never writes over a round whose file says another number', async () => {
  const { push, act, file } = newGrill();
  await push('gate');
  await act('abort');
  const first = readFileSync(file('1.json'), 'utf8');
  writeFileSync(file('2.json'), first);
  const { status, text } = await push('roof');
  assert.strictEqual(status, 409);
  assert.include(text, file('2.json'));
  assert.strictEqual(readFileSync(file('2.json'), 'utf8'), first);
});

it('a round of a later version, with a status that is not known here, takes and gives nothing', async () => {
  const { dir, push, act, file } = newGrill();
  await push('gate');
  const round = JSON.parse(readFileSync(file('1.json'), 'utf8'));
  writeFileSync(file('1.json'), JSON.stringify({ ...round, status: 'paused' }));
  assert.deepStrictEqual(await act('draft', draft), {
    status: 409,
    text: 'round 1 is already paused',
  });
  assert.strictEqual(claimRound(dir), null);
  assert.deepStrictEqual(JSON.parse((await push('roof')).text), { round: 2, appended: false });
});

it('a gap in the numbers hides the later rounds, and the next round comes after all of them', async () => {
  const { dir, push, act, file } = newGrill();
  await push('gate');
  await act('abort');
  await push('roof');
  await act('submit', { round: 2 });
  rmSync(file('1.json'));
  assert.deepStrictEqual(allRounds(dir), []);
  assert.strictEqual(claimRound(dir), null);
  assert.deepStrictEqual(JSON.parse((await push('door')).text), { round: 3, appended: false });
});

it.skipIf(process.getuid?.() === 0)(
  'an answer in a folder that cannot be synced counts as saved, sent and claimed',
  async (t) => {
    const { dir, push, act, file } = newGrill();
    await push('gate');
    const folder = join(dir, 'rounds');
    chmodSync(folder, 0o300);
    t.onTestFinished(() => chmodSync(folder, 0o700));
    assert.strictEqual((await act('draft', draft)).status, 200);
    assert.strictEqual((await act('submit')).status, 200);
    const claimed = claimRound(dir);
    assert.strictEqual(claimed?.questions[0].draft.notes, draft.notes);
    assert.strictEqual(JSON.parse(readFileSync(file('1.json'), 'utf8')).delivered, true);
  },
);

it.skipIf(process.platform !== 'darwin')(
  'a claimed round is printed although its file cannot be changed any more',
  async (t) => {
    const { dir, push, act, file } = newGrill();
    await push('gate');
    await act('draft', draft);
    await act('submit');
    execFileSync('chflags', ['uchg', file('1.json')]);
    t.onTestFinished(() => void execFileSync('chflags', ['nouchg', file('1.json')]));
    assert.strictEqual(claimRound(dir)?.questions[0].draft.notes, draft.notes);
    assert.strictEqual(claimRound(dir), null);
  },
);
