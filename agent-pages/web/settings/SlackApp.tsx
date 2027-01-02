import type { AppState } from './responses.ts';
import { SlackAppView } from './SlackApp.view.tsx';

const time = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const dayAndTime = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

function about(app: AppState | null) {
  switch (app?.kind) {
    case 'unchecked':
      return 'The pages hold no key now. The check reads it from 1Password.';
    case 'asking':
      return 'Checking the key…';
    case 'works':
      return `Works, as ${app.user} in ${app.team}. This is the key that was in 1Password on ${dayAndTime(app.readAt)}. If you changed it since, turn Slack off in every repository and on again, so that the next check reads the new one.`;
    default:
      return 'Loading…';
  }
}

function problem(app: AppState | null) {
  switch (app?.kind) {
    case 'unreadable':
      return `The pages got no key from 1Password. Store the “User OAuth Token” of your Slack app as the field ${app.field} of the item dotfiles in the vault Agents, then check again. If it is there, the Mac may be offline, or the server was started over SSH and cannot reach the Keychain: run ea-page stop, and start it again from a terminal on the Mac.`;
    case 'expires':
      return 'This key runs out after a few hours, so it is not used. A key that lasts begins with xoxp-.';
    case 'wrongKind':
      return 'This is not the key that the pages need. Copy the “User OAuth Token” of your Slack app, which begins with xoxp-.';
    case 'refused':
      return 'Slack does not take this key.';
    case 'denied':
      return 'Your Slack workspace does not let this app in.';
    case 'twoFactor':
      return 'Slack wants you to set up two-factor authentication for your account first.';
    case 'moving':
      return 'Your Slack workspace is being moved into an organization. Check again when that is done.';
    case 'down':
      return 'Slack has a fault of its own now. Check again later.';
    case 'unknown':
      return app.error
        ? `Slack refused with an error that the pages do not know: ${app.error}.`
        : 'Slack refused with an error that the pages do not know.';
    case 'scopes':
      return 'The key works, but your Slack app lacks these User Token Scopes. Add them and reinstall the app:';
    case 'paused':
      return `Slack asked for a pause until ${time(app.until)}.`;
    case 'silent':
      return 'Slack gave no answer that can be read.';
    default:
      return '';
  }
}

type Props = {
  app: AppState | null;
  error: string;
  isPressed: boolean;
  onCheck: () => void;
};

export function SlackApp({ app, error, isPressed, onCheck }: Props) {
  const isBusy = isPressed || app?.kind === 'asking';
  const button = app
    ? {
        isDisabled: isBusy || !app.links.check,
        label: isBusy ? 'Checking…' : app.kind === 'unchecked' ? 'Check the key' : 'Check again',
      }
    : undefined;
  return (
    <SlackAppView
      wrong={error || problem(app)}
      about={about(app)}
      missing={app?.kind === 'scopes' && !error ? app.missing : undefined}
      button={button}
      onCheck={onCheck}
    />
  );
}
