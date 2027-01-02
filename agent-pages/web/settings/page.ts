import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { Usage } from '../shell/Usage.tsx';
import {
  chooseScheme,
  followScheme,
  notificationState,
  storedScheme,
  turnNotificationsOff,
  turnNotificationsOn,
} from '../../settings.mjs';
import { drawCounting, loadCounting } from './usage-store.tsx';
import { drawHelpers, loadHelpers } from './helpers-store.tsx';
import { drawLinear, loadLinear, slackIsIn } from './linear.tsx';
import { showRepository } from './repository.ts';
import { serverSwitch } from './server-switch.ts';
import { showSlackApp } from './slack-app.tsx';

const ABOUT = {
  insecure: 'Notifications need an https address or localhost, and this address is neither.',
  unsupported: 'This browser does not support notifications.',
  blocked:
    'This browser blocks notifications from this address, and only the browser’s own settings can change that.',
};
const notifications = document.querySelector<HTMLInputElement>('#notifications');
const about = document.getElementById('notifications-about');

function blockedAbout(state: ReturnType<typeof notificationState>) {
  return state === 'on' || state === 'off' ? undefined : ABOUT[state];
}

function draw() {
  const scheme = storedScheme() ?? '';
  for (const input of document.querySelectorAll<HTMLInputElement>('#theme input'))
    input.checked = input.value === scheme;
  const state = notificationState();
  if (!notifications || !about) return;
  notifications.checked = state === 'on';
  // Not `disabled`, which would take the focus away from a user who has just been refused.
  const blocked = blockedAbout(state);
  notifications.setAttribute('aria-disabled', String(Boolean(blocked)));
  about.textContent =
    blocked ??
    'They come while Briefs, Grills, Slack or Later of any repository is open in a tab. These settings and the list of all open briefs and grills send none. They say when new items wait on you on Grills or Briefs, when your EA replies, when a grill is finished, and when an agent is blocked.';
}

document.getElementById('theme')?.addEventListener('change', (e) => {
  if (e.target instanceof HTMLInputElement) chooseScheme(e.target.value);
});
notifications?.addEventListener('click', (e) => {
  if (notifications.getAttribute('aria-disabled') === 'true') e.preventDefault();
});
notifications?.addEventListener('change', async () => {
  if (notifications.getAttribute('aria-disabled') === 'true') return draw();
  const state = notificationState();
  if (state === 'on') turnNotificationsOff();
  const asked = state === 'off' ? turnNotificationsOn() : null;
  // The switch stays off while the browser asks.
  draw();
  await asked;
  draw();
});

// Whether the server ends the old session of an EA by itself.
const loadWaits = serverSwitch('waits', './ea/api/waits');
const loadCloseOld = serverSwitch('close-old', './ea/api/close-old');
const loadSlackSwitch = serverSwitch('slack', './slack/api/on', ({ name, on, links }) => {
  showRepository(name);
  const appLink = document.getElementById('slack-app-link');
  if (appLink) appLink.hidden = !on;
  showSlackApp(on ? links.app : undefined);
});
async function loadSlack() {
  void loadWaits();
  await loadSlackSwitch();
  slackIsIn();
}

const appAnchor = document.querySelector<HTMLAnchorElement>('#slack-app-link a');
appAnchor?.addEventListener('click', (e) => {
  e.preventDefault();
  // A new entry in the history would make Back stay on this page.
  location.replace(appAnchor.href);
});

createRoot(document.querySelector('#settings-usage')!).render(createElement(Usage));

// Going back in the history keeps the open session or workstream, which the address of the referrer lacks.
const back = document.querySelector<HTMLAnchorElement>('#back');
if (back && new URL(document.referrer || 'about:blank').origin === location.origin) {
  back.href = document.referrer;
  back.addEventListener('click', (e) => {
    if (history.length < 2 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    history.back();
  });
}

followScheme();
addEventListener('storage', draw);
// The user can come back from the browser's settings, or from another tab.
addEventListener('focus', () => {
  draw();
  void loadCloseOld();
  void loadCounting();
  void loadHelpers();
  void loadSlack();
  void loadLinear();
});
draw();
void loadCloseOld();
drawCounting();
void loadCounting();
drawHelpers();
void loadHelpers();
void loadSlack();
drawLinear();
void loadLinear();
