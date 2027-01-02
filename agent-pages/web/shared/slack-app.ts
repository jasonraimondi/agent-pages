// What is wrong with the user's own Slack app, in the words of the settings and of the list.
import type { Problem } from '../../src/slack/problem.ts';

const time = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function slackAppProblem(problem: Problem): string {
  switch (problem.kind) {
    case 'unreadable':
      return `The pages got no key from 1Password. Store the “User OAuth Token” of your Slack app as the field ${problem.field} of the item dotfiles in the vault Agents, then check again. If it is there, the Mac may be offline, or the server was started over SSH and cannot reach the Keychain: run ea-page stop, and start it again from a terminal on the Mac.`;
    case 'expires':
      return 'This key runs out after a few hours, so it is not used. A key that lasts begins with xoxp-.';
    case 'wrongKind':
      return 'This is not the key that the pages need. Copy the “User OAuth Token” of your Slack app, which begins with xoxp-.';
    case 'refused':
      return 'Slack does not take this key.';
    case 'denied':
      return 'Your Slack workspace does not let this app in.';
    case 'noSearch':
      return 'Your Slack workspace does not allow the search that the pages need.';
    case 'twoFactor':
      return 'Slack wants you to set up two-factor authentication for your account first.';
    case 'moving':
      return 'Your Slack workspace is being moved into an organization. Check again when that is done.';
    case 'down':
      return 'Slack has a fault of its own now. Check again later.';
    case 'unknown':
      return problem.error
        ? `Slack refused with an error that the pages do not know: ${problem.error}.`
        : 'Slack refused with an error that the pages do not know.';
    case 'scopes':
      return 'The key works, but your Slack app lacks these User Token Scopes. Add them and reinstall the app:';
    case 'paused':
      return `Slack asked for a pause until ${time(problem.until)}.`;
    case 'silent':
      return 'Slack gave no answer that can be read.';
  }
}

export function isSlackAppProblem(x: unknown): x is Problem {
  if (!x || typeof x !== 'object' || !('kind' in x)) return false;
  const { kind, field, error, missing, until } = x as Record<string, unknown>;
  switch (kind) {
    case 'unreadable':
      return typeof field === 'string';
    case 'unknown':
      return error === null || typeof error === 'string';
    case 'scopes':
      return Array.isArray(missing) && missing.every((s: unknown) => typeof s === 'string');
    case 'paused':
      return typeof until === 'number';
    case 'expires':
    case 'wrongKind':
    case 'refused':
    case 'denied':
    case 'noSearch':
    case 'twoFactor':
    case 'moving':
    case 'down':
    case 'silent':
      return true;
    default:
      return false;
  }
}
