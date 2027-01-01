// Whether the key of the user's own Slack app works. Only a press of the button reads it.
import type { Link } from '../../server.ts';
import { follow, request } from '../shared/requests.ts';
import { render } from '../shared/render.tsx';
import { appFrom, type AppState } from './responses.ts';
import { errorMessage } from './server-switch.ts';
import { SlackApp } from './SlackApp.tsx';

let slackLink: Link | undefined;
let slackApp: AppState | null = null;
let slackAppError = '';
let slackAppTimer: ReturnType<typeof setTimeout> | undefined;
/** Counts the requests, so that only the answer to the last one shows. */
let slackAppTurn = 0;
let isPressed = false;

export function showSlackApp(link?: Link) {
  if (!link) {
    clearTimeout(slackAppTimer);
    slackAppTurn += 1;
    slackLink = undefined;
    slackApp = null;
    slackAppError = '';
    return drawSlackApp();
  }
  slackLink = link;
  drawSlackApp();
  if (!isPressed) void loadSlackApp(() => request(link.href));
}

async function loadSlackApp(send: () => Promise<unknown>, before = '') {
  clearTimeout(slackAppTimer);
  const turn = (slackAppTurn += 1);
  let failure = '';
  const next = await send()
    .then(appFrom)
    .catch((err: unknown) => {
      failure = before || `This cannot be checked now: ${errorMessage(err)}.`;
    });
  if (turn !== slackAppTurn) return;
  slackApp = next ?? slackApp;
  slackAppError = failure || (next?.askAgainIn ? '' : before);
  drawSlackApp();
  const again = slackApp?.askAgainIn;
  if (again)
    slackAppTimer = setTimeout(() => {
      const link = slackLink;
      if (link) void loadSlackApp(() => request(link.href));
    }, again);
}

async function checkSlackApp() {
  const check = slackApp?.links.check;
  if (isPressed || !check) return;
  isPressed = true;
  drawSlackApp();
  await loadSlackApp(() => follow(check, {}));
  isPressed = false;
  drawSlackApp();
  // The server can have taken the press although its reply was lost, and then the check goes on.
  const link = slackLink;
  if (slackAppError && link) void loadSlackApp(() => request(link.href), slackAppError);
}

function drawSlackApp() {
  render(
    slackLink ? (
      <SlackApp
        app={slackApp}
        error={slackAppError}
        isPressed={isPressed}
        onCheck={checkSlackApp}
      />
    ) : null,
    document.getElementById('slack-app'),
  );
}
