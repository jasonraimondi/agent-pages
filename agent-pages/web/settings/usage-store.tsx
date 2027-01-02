// Whether the server counts uses, and the store that it sends them to.
import { render } from '../shared/render.tsx';
import { askLater, follow, request } from '../shared/requests.ts';
import { Counting } from './Counting.tsx';
import { countingFrom, type CountingState } from './responses.ts';
import { errorMessage } from './server-switch.ts';

let counting: CountingState | null = null;
let error = '';
/** The last press, if it did not reach the server as far as the page knows. */
let unsaved: { on: boolean; why: string } | null = null;
/** What he typed and did not turn on yet. No answer of the server takes it away. */
let typed: string | null = null;
let isSaving = false;

/** Asks again while the server waits for the first answer of the store. */
const planNext = askLater(loadCounting);

export async function loadCounting() {
  if (isSaving) return;
  const asked = counting;
  try {
    const next = countingFrom(await request('./api/telemetry'));
    // A change since then has a newer answer.
    if (isSaving || counting !== asked) return;
    counting = next;
    error = '';
    if (unsaved?.on === next.on) unsaved = null;
  } catch (err) {
    if (isSaving || counting !== asked) return;
    error = `This cannot be set now: ${errorMessage(err)}.`;
  }
  planNext(counting?.askAgainIn);
  drawCounting();
}

async function choose(on: boolean) {
  if (isSaving || !counting) return;
  const address = typed ?? counting.address;
  isSaving = true;
  error = '';
  unsaved = null;
  drawCounting();
  try {
    const body = on ? { on, address } : { on };
    counting = countingFrom(await follow(counting.links.choose, body));
    typed = null;
  } catch (err) {
    unsaved = { on, why: `Not saved: ${errorMessage(err)}.` };
  }
  isSaving = false;
  planNext(counting.askAgainIn);
  drawCounting();
  // The server can have taken the press although its reply was lost.
  if (unsaved) void loadCounting();
}

function type(address: string) {
  typed = address;
  drawCounting();
}

export function drawCounting() {
  const saved = counting?.address ?? '';
  render(
    <Counting
      counting={counting}
      address={counting?.on ? saved : (typed ?? saved)}
      error={unsaved?.why ?? error}
      isSaving={isSaving}
      onChoose={choose}
      onType={type}
    />,
    document.getElementById('counting'),
  );
}
