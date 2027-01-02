// Whether the server counts uses, and the store that it sends them to.
import { render } from '../shared/render.tsx';
import { follow, request } from '../shared/requests.ts';
import { Counting } from './Counting.tsx';
import { countingFrom, type CountingState } from './responses.ts';
import { errorMessage } from './server-switch.ts';

let counting: CountingState | null = null;
let error = '';
/** What he typed and did not turn on yet. No answer of the server takes it away. */
let typed: string | null = null;
let isSaving = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Asks again while the server waits for the first answer of the store. */
function askLater() {
  clearTimeout(timer);
  if (counting?.askAgainIn) timer = setTimeout(loadCounting, counting.askAgainIn);
}

export async function loadCounting(before = '') {
  if (isSaving) return;
  const asked = counting;
  try {
    const next = countingFrom(await request('./api/telemetry'));
    // A change since then has a newer answer.
    if (isSaving || counting !== asked) return;
    counting = next;
    error = before;
  } catch (err) {
    if (isSaving || counting !== asked) return;
    error = before || `This cannot be set now: ${errorMessage(err)}.`;
  }
  askLater();
  drawCounting();
}

async function choose(on: boolean) {
  if (isSaving || !counting) return;
  const address = typed ?? counting.address;
  isSaving = true;
  error = '';
  drawCounting();
  try {
    const body = on ? { on, address } : { on };
    counting = countingFrom(await follow(counting.links.choose, body));
    typed = null;
  } catch (err) {
    error = `Not saved: ${errorMessage(err)}.`;
  }
  isSaving = false;
  askLater();
  drawCounting();
  // The server can have taken the press although its reply was lost.
  if (error) void loadCounting(error);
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
      error={error}
      isSaving={isSaving}
      onChoose={choose}
      onType={type}
    />,
    document.getElementById('counting'),
  );
}
