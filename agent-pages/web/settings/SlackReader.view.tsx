import type { Reader } from '../../slack/server.ts';

const OPTIONS: [Reader, string][] = [
  ['connector', 'Claude’s connector'],
  ['app', 'Your Slack app'],
];

type Props = {
  reader: Reader | undefined;
  isOff: boolean;
  error: string;
  onPick: (reader: Reader) => void;
};

export function SlackReaderView({ reader, isOff, error, onPick }: Props) {
  return (
    <>
      <h3 id="slack-reader-heading">Read Slack with</h3>
      <div
        className="choices"
        role="radiogroup"
        aria-labelledby="slack-reader-heading"
        aria-describedby="slack-reader-about"
      >
        {OPTIONS.map(([value, name]) => (
          <label key={value} className="option">
            <input
              type="radio"
              name="reader"
              value={value}
              checked={reader === value}
              aria-disabled={isOff}
              onClick={(e) => {
                if (isOff) e.preventDefault();
              }}
              onChange={() => {
                if (!isOff) onPick(value);
              }}
            />
            {name}
          </label>
        ))}
      </div>
      <p id="slack-reader-about" className="about">
        With your app, the pages search Slack themselves, and Claude only says what waits on you.
        For that it gets the messages of at most 12 conversations, without the names and ids that
        Slack adds. Their text still goes to Anthropic. “Check now” reads the key from 1Password
        when the pages hold none.
      </p>
      <div className="problem">
        <p role="status">{error}</p>
      </div>
    </>
  );
}
