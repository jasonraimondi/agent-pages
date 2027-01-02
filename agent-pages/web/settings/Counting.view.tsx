type Props = {
  field: string;
  isOn: boolean;
  isStuck: boolean;
  address: string;
  isFixed: boolean;
  state: string;
  isWrong: boolean;
  onChoose: (on: boolean) => void;
  onType: (address: string) => void;
};

export function CountingView({
  field,
  isOn,
  isStuck,
  address,
  isFixed,
  state,
  isWrong,
  onChoose,
  onType,
}: Props) {
  return (
    <>
      <h3 id="counting-heading">Usage</h3>
      <label className="option">
        Send what I use to my own store{' '}
        <input
          id="counting-on"
          type="checkbox"
          role="switch"
          checked={isOn}
          aria-disabled={isStuck}
          aria-describedby="counting-about"
          onClick={(e) => {
            if (isStuck) e.preventDefault();
          }}
          onChange={(e) => {
            // React derives change from click even when the click was canceled.
            if (!e.nativeEvent.defaultPrevented) onChoose(!isOn);
          }}
        />
      </label>
      <p id="counting-about" className="about">
        It sends the name of each feature that you use, with the time, how long it took, whether it
        worked, the kind of a message and counts such as the number of answers, and never a text,
        title, path, repository or ticket.
      </p>
      <label className="field">
        Address
        <input
          id="counting-address"
          type="url"
          value={address}
          readOnly={isFixed}
          placeholder="https://observe.example.com/api/default"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby="counting-address-about"
          onChange={(e) => onType(e.currentTarget.value)}
        />
      </label>
      <p id="counting-address-about" className="about">
        It is your OpenObserve, with /api/ and the name of the organization at the end, and can be
        changed while the switch is off. The pages read the sign-in from 1Password: the field{' '}
        {field} of the item dotfiles in the vault Agents.
        {/^http:/i.test(address) && ' With http://, others on the way can read that sign-in.'}
      </p>
      <div role="status">
        {isWrong ? (
          <div className="problem">
            <p>{state}</p>
          </div>
        ) : (
          <p className="about">{state}</p>
        )}
      </div>
    </>
  );
}
