import { slackAppProblem } from '../shared/slack-app.ts';
import type { AppState } from './responses.ts';
import { SlackAppView } from './SlackApp.view.tsx';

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

const problem = (app: AppState | null) =>
  !app || app.kind === 'unchecked' || app.kind === 'asking' || app.kind === 'works'
    ? ''
    : slackAppProblem(app);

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
