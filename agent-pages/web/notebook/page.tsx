import { ConnectionBanner } from '../shared/ConnectionBanner.tsx';
import { connectEvents, type Status } from '../shared/events.ts';
import { rememberPlace } from '../shared/place.ts';
import { render } from '../shared/render.tsx';
import { askLater, request } from '../shared/requests.ts';
import { refreshAttention } from '../shell/blocked.ts';
import { refreshPages } from '../shell/navigation.ts';
import type { Note, Rows } from '../../src/notebook/vault.ts';
import { headingKey, hashOf, placeOf } from './address.ts';
import { FilesView } from './Files.view.tsx';
import { NoteView } from './Note.view.tsx';
import { type Prefs, readPrefs, savePrefs, WINDOWS } from './prefs.ts';

type Rooted = { root: string };

/** Agents write while he reads. */
const REFRESH_MS = 10_000;

let prefs = readPrefs();
let place = placeOf(location.hash) ?? null;
let root = '';
let lists = new Map<string, Rows>();
let note: Note | null = null;
/** Why the open note cannot be shown. */
let problem = '';
let loadError = '';
let connectionStatus: Status = 'connecting';
let updateAvailable = false;
// An answer that comes after a newer request can be of another note or another choice.
let asked = 0;
/** The path that was open before, while what the address names is not drawn yet. */
let arriving: { from: string } | null = { from: '' };

const ask = async <T,>(route: string, query: Record<string, string>) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The server and the page are of one version.
  (await request(`api/${route}?${new URLSearchParams(query)}`)) as T & Rooted;

const statusOf = (err: unknown) =>
  err && typeof err === 'object' && 'status' in err ? err.status : undefined;

function filter() {
  const hours = WINDOWS[prefs.window];
  return {
    sort: prefs.sort,
    ...(prefs.kind === 'MD' && { notes: '' }),
    ...(hours && { hours: String(hours) }),
  };
}

/** Gives null for what the server does not have or does not show. */
const unlessRefused = <T,>(answer: Promise<T>, refused: (message: string) => void = () => {}) =>
  answer.catch((err: unknown) => {
    const status = statusOf(err);
    if (status !== 404 && status !== 415) throw err;
    refused(err instanceof Error ? err.message : String(err));
    return null;
  });

async function loadLists(next: Map<string, Rows>) {
  if (prefs.view === 'Flat') {
    const all = await ask<Rows>('files', filter());
    next.set('', all);
    return all.root;
  }
  const [top] = await Promise.all([
    ask<Rows>('folder', { path: '', ...filter() }),
    ...prefs.folders.map(async (path) => {
      const rows = await unlessRefused(ask<Rows>('folder', { path, ...filter() }));
      if (rows) next.set(path, rows);
      else prefs = { ...prefs, folders: prefs.folders.filter((open) => open !== path) };
    }),
  ]);
  next.set('', top);
  return top.root;
}

const load = askLater(async () => {
  const number = ++asked;
  const next = new Map<string, Rows>();
  let nextNote: Note | null = null;
  let nextProblem = '';
  async function loadPlace() {
    const path = place?.path;
    if (!path) return;
    const refused = (message: string) => {
      nextProblem = message;
    };
    if (!path.endsWith('/')) nextNote = await unlessRefused(ask<Note>('note', { path }), refused);
    else {
      const query = { path: path.slice(0, -1), sort: 'Name' };
      const rows = await unlessRefused(ask<Rows>('folder', query), refused);
      if (rows) next.set(path, rows);
    }
  }
  try {
    const [nextRoot] = await Promise.all([loadLists(next), loadPlace()]);
    if (number !== asked) return;
    root = nextRoot;
    lists = next;
    if (JSON.stringify(nextNote) !== JSON.stringify(note)) note = nextNote;
    problem = nextProblem;
    loadError = '';
    draw();
    arrive();
    load(REFRESH_MS);
  } catch (err) {
    if (number !== asked) return;
    loadError = err instanceof Error ? err.message : String(err);
    draw();
    throw err;
  }
});

function change(next: Partial<Prefs>) {
  prefs = { ...prefs, ...next };
  savePrefs(prefs);
  draw();
  load(0);
}

function toggle(path: string) {
  const isOpen = prefs.folders.includes(path);
  const others = prefs.folders.filter((open) => open !== path && !open.startsWith(`${path}/`));
  change({ folders: isOpen ? others : [...prefs.folders, path] });
}

function draw() {
  const path = place?.path;
  document.title = path ? `${path.replace(/\/$/, '').split('/').at(-1)} · Notebook` : 'Notebook';
  const tree = {
    root,
    lists,
    isOpen: (at: string) => prefs.folders.includes(at),
    toggle,
    current: path,
  };
  render(
    <>
      <ConnectionBanner
        status={connectionStatus}
        hasContent={false}
        isUnsaved={false}
        updateAvailable={updateAvailable}
      />
      <div className={path ? 'notebook has-note' : 'notebook'}>
        {loadError ? (
          <p className="about failed" role="status">
            This cannot be shown now: {loadError}. Trying again…
          </p>
        ) : null}
        <FilesView
          tree={tree}
          prefs={prefs}
          choose={(key, choice) => {
            // A list of another kind takes the place of this one.
            lists = new Map([...lists].filter(([at]) => at.endsWith('/')));
            change({ [key]: choice });
          }}
        />
        {path ? (
          <NoteView
            key={path}
            path={path}
            note={note?.path === path ? note : null}
            problem={problem}
            tree={tree}
          />
        ) : null}
      </div>
    </>,
    document.getElementById('main'),
  );
}

const returnToPlace = rememberPlace();

const headingNamed = (name: string) =>
  [...document.querySelectorAll('.note .text :is(h2, h3, h4, h5, h6)')].find(
    (heading) => headingKey(heading.textContent) === headingKey(name),
  );

/** Goes to where the user was in what he opened, or to the heading or the top of it, and gives the keyboard a place there. */
function arrive() {
  if (!arriving) return;
  const { from } = arriving;
  arriving = null;
  const heading = place?.heading ? headingNamed(place.heading) : undefined;
  if (!returnToPlace()) {
    if (heading) heading.scrollIntoView({ behavior: 'instant' });
    else scrollTo({ top: 0, behavior: 'instant' });
  }
  if (!from && !place) return;
  const row = [...document.querySelectorAll<HTMLElement>('.files a')].find(
    (a) => a.getAttribute('href') === hashOf(from),
  );
  const title = document.querySelector<HTMLElement>(place ? '#note-title' : '#files-title');
  ((!place && row) || title)?.focus({ preventScroll: true });
}

draw();
addEventListener('hashchange', () => {
  const next = placeOf(location.hash);
  // The link to the main content makes an entry of the history of its own.
  if (next === undefined) return void returnToPlace();
  arriving = { from: place?.path ?? '' };
  if (next?.path !== place?.path) problem = '';
  place = next;
  draw();
  load(0);
});
const refresh = () => {
  load(0);
  void refreshPages();
  void refreshAttention();
};
connectEvents({
  channel: 'notebook',
  onOpen: refresh,
  onLinks: () => {
    void refreshPages();
    void refreshAttention();
  },
  onWake: refresh,
  onStatus: (next) => {
    connectionStatus = next;
    draw();
  },
  onUpdate: (available) => {
    updateAvailable = available;
    draw();
  },
});
