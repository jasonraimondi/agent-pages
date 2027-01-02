// How many tasks may be in work at once in this repository, and which vendors its files may go to.
import type { Vendor } from '../../src/helpers/table.ts';
import { render } from '../shared/render.tsx';
import { ANSWER_MS, follow, request } from '../shared/requests.ts';
import { Helpers } from './Helpers.tsx';
import { helpersFrom, type Helpers as Settings } from './responses.ts';
import { errorMessage } from './server-switch.ts';

let known: Settings | null = null;
/** The last answer of the server, without the changes that it has not taken yet. */
let confirmed: Settings | null = null;
/** False once the server said that this repository has nothing on the pages. */
let isListed = true;
let error = '';
/** A change that failed as far as the page knows, and whether an answer of the server shows it after all. */
let unsaved: { why: string; isIn: (now: Settings) => boolean } | null = null;
let changes = Promise.resolve();
let left = 0;
/** The number that he chose last. */
let wanted: number | undefined;
const leaving = new Set<Vendor>();

/** Sends the changes one after the other, and shows an answer only when no newer change waits. */
function change(send: () => Promise<unknown>, isIn: (now: Settings) => boolean) {
  error = '';
  unsaved = null;
  left += 1;
  drawHelpers();
  changes = changes.then(async () => {
    try {
      confirmed = helpersFrom(await send());
    } catch (err) {
      unsaved = { why: `Not saved: ${errorMessage(err)}.`, isIn };
    }
    left -= 1;
    if (left > 0) return;
    // A new object, so that a look which began before the change does not count as current.
    known = confirmed && { ...confirmed };
    leaving.clear();
    drawHelpers();
    // The server can have taken the change although its reply was lost.
    if (unsaved) void loadHelpers();
  });
}

export async function loadHelpers() {
  if (left > 0) return;
  const asked = known;
  try {
    const next = helpersFrom(await request('./api/helpers'));
    if (known !== asked || left > 0) return;
    known = confirmed = next;
    isListed = next !== null;
    error = '';
    if (next && unsaved?.isIn(next)) unsaved = null;
  } catch (err) {
    if (known !== asked || left > 0) return;
    error = `This cannot be set now: ${errorMessage(err)}.`;
  }
  drawHelpers();
}

function choose(builders: number) {
  if (!known) return;
  const { choose: link } = known.links;
  known = { ...known, builders };
  wanted = builders;
  change(
    () => follow(link, { builders }, AbortSignal.timeout(ANSWER_MS)),
    (now) => now.builders === wanted,
  );
}

function takeBack(vendor: Vendor) {
  const link = known?.vendors.find((one) => one.vendor === vendor)?.links.takeBack;
  if (!link) return;
  leaving.add(vendor);
  change(
    () => follow(link, { vendor }, AbortSignal.timeout(ANSWER_MS)),
    (now) => now.vendors.some((one) => one.vendor === vendor && !one.isAllowed),
  );
}

export function drawHelpers() {
  const row = document.activeElement?.closest('#helpers li');
  render(
    isListed ? (
      <Helpers
        known={known}
        error={unsaved?.why ?? error}
        leaving={leaving}
        onChoose={choose}
        onTakeBack={takeBack}
      />
    ) : null,
    document.getElementById('helpers'),
  );
  // The button goes with the yes, and the focus stays in its row.
  if (row instanceof HTMLElement && document.activeElement === document.body) row.focus();
}
