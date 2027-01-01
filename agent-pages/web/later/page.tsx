import { render } from '../shared/render.tsx';
import { refreshAttention } from '../shell/blocked.ts';
import { refreshPages } from '../shell/navigation.ts';
import { connectEvents, type Status } from '../shared/events.ts';
import { rememberPlace } from '../shared/place.ts';
import { askLater, request } from '../shared/requests.ts';
import { groupsFrom, type Group } from './groups.ts';
import { LaterView } from './Later.view.tsx';

let groups: Group[] | null = null;
let loadError = '';
let connectionStatus: Status = 'connecting';
let updateAvailable = false;
// An answer that comes after a newer request can be older than what that one brings.
let asked = 0;

const load = askLater(async () => {
  const number = ++asked;
  try {
    const view = await request('api/view');
    if (number !== asked) return;
    groups = groupsFrom(view);
    loadError = '';
  } catch (err) {
    loadError = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    draw();
  }
});

const returnToPlace = rememberPlace();
let hasReturned = false;

function draw() {
  const row = document.activeElement?.closest('.put-off li a');
  render(
    <LaterView
      groups={groups}
      loadError={loadError}
      status={connectionStatus}
      updateAvailable={updateAvailable}
    />,
    document.getElementById('main'),
  );
  if (row && !row.isConnected) document.querySelector('h1')?.focus({ preventScroll: true });
  if (groups && !hasReturned) {
    hasReturned = true;
    returnToPlace();
  }
}

draw();
// The link to the main content makes an entry of the history of its own.
addEventListener('hashchange', returnToPlace);
const refresh = () => {
  load(0);
  void refreshPages();
  void refreshAttention();
};
connectEvents({
  channel: 'later',
  onOpen: refresh,
  onLinks: refresh,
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
