// The user's own Slack app: the only file that knows the address of Slack and the name of the key.
import { App } from '../src/slack/app.ts';
import { ofThisMachine } from '../src/slack/slack.ts';

export { METHODS } from '../src/slack/methods.ts';

export class SlackApp extends App {
  constructor() {
    super({ address: 'https://slack.com/api/', secret: 'SLACK_USER_TOKEN' }, ofThisMachine);
  }
}
