type Props = {
  wrong: string;
  about: string;
  missing?: string[];
  button?: { isDisabled: boolean; label: string };
  onCheck: () => void;
};

export function SlackAppView({ wrong, about, missing, button, onCheck }: Props) {
  return (
    <>
      <h3 id="slack-app-heading" tabIndex={-1}>
        Your Slack app
      </h3>
      <div role="status">
        {wrong ? (
          <div className="problem">
            <p>{wrong}</p>
          </div>
        ) : (
          <p className="about">{about}</p>
        )}
        {missing ? (
          <ul>
            {missing.map((scope) => (
              <li key={scope}>
                <code>{scope}</code>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {button ? (
        <button type="button" aria-disabled={button.isDisabled} onClick={onCheck}>
          {button.label}
        </button>
      ) : null}
      <p className="about">
        The list does not use this app yet: Claude still reads Slack through its own connector.
      </p>
    </>
  );
}
