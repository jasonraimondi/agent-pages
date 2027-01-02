import { follow, request } from '../shared/requests.ts';
import { render } from '../shared/render.tsx';
import {
  canChoose,
  linearFrom,
  type LinearSettings,
  type Tickets as Choices,
} from './responses.ts';
import { errorMessage } from './server-switch.ts';
import { Tickets } from './Tickets.tsx';
import { showRepository } from './repository.ts';

// What the server knows of Linear for this tenant.
let linear: LinearSettings | null = null;
/** The last answer of the server, without the changes that it has not taken yet. */
let confirmed: LinearSettings | null = null;
let linearError = '';
let changes = Promise.resolve();
let left = 0;
/** Whether the first answer about Slack is in. It moves Tickets, so a tap on one choice there could land on another. */
let isSlackIn = false;

export function slackIsIn() {
  isSlackIn = true;
  drawLinear();
}

/** Sends the changes one after the other, and shows an answer only when no newer change waits. */
function change(send: () => Promise<unknown>) {
  linearError = '';
  left += 1;
  drawLinear();
  changes = changes.then(async () => {
    let next = null;
    let failure = '';
    try {
      next = confirmed = linearFrom(await send());
    } catch (err) {
      failure = `Not saved: ${errorMessage(err)}.`;
    }
    left -= 1;
    if (left > 0) return;
    // A new object, so that a look which began before the change does not count as current.
    linear = confirmed && { ...confirmed };
    linearError = failure;
    drawLinear();
    if (next) void loadTeams();
    else void loadLinear(failure);
  });
}

async function loadTeams() {
  const asked = linear;
  if (!canChoose(asked) || !asked.links.teams) return;
  const next = await request(asked.links.teams.href)
    .then(linearFrom)
    .catch((): Choices => ({ ...asked, problem: { kind: 'silent' } }));
  if (linear !== asked || left > 0) return;
  linear = confirmed = next;
  drawLinear();
}

export async function loadLinear(failure = '') {
  if (left > 0) return;
  const asked = linear;
  try {
    const next = linearFrom(await request('./api/linear'));
    if (linear !== asked || left > 0) return;
    linear = confirmed = next;
    linearError = failure;
  } catch (err) {
    if (linear !== asked || left > 0) return;
    linearError = failure || `Tickets cannot be set now: ${errorMessage(err)}.`;
  }
  drawLinear();
  await loadTeams();
}

function send(kind: 'choose' | 'check', body: object) {
  if (!canChoose(linear)) throw new Error('Tickets cannot be set now');
  return follow(linear.links[kind], body);
}

function choose(on: boolean, isLocal = false) {
  if (!canChoose(linear)) return;
  linear = { ...linear, on, isLocal };
  change(() => send('choose', { on, isLocal }));
}
function pick(team: string, isPicked: boolean) {
  if (!canChoose(linear)) return;
  linear = { ...linear, teams: linear.teams.map((t) => (t.id === team ? { ...t, isPicked } : t)) };
  change(() => send('choose', { team, isPicked }));
}

function check() {
  if (left === 0) change(() => send('check', {}));
}

export function drawLinear() {
  if (linear) showRepository(linear.name);
  // The choices take their room before the server answers, so that the answer moves no other setting.
  const known = isSlackIn && canChoose(linear) ? linear : null;
  render(
    linear && !canChoose(linear) ? null : (
      <Tickets
        known={known}
        error={linearError}
        isChecking={left > 0}
        onChoose={choose}
        onPick={pick}
        onCheck={check}
      />
    ),
    document.getElementById('linear'),
  );
}
