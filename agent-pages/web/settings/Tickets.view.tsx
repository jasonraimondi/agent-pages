import type { Tickets } from './responses.ts';

type Props = {
  known: Tickets | null;
  isStuck: boolean;
  wrong: string;
  canCheck: boolean;
  isChecking: boolean;
  onChoose: (on: boolean, isLocal?: boolean) => void;
  onPick: (team: string, isPicked: boolean) => void;
  onCheck: () => void;
};

function Place({
  id,
  name,
  isPicked,
  isOff,
  onPick,
}: {
  id: string;
  name: string;
  isPicked: boolean;
  isOff: boolean;
  onPick: () => void;
}) {
  return (
    <label className="option">
      <input
        id={id}
        type="radio"
        name="tickets"
        checked={isPicked}
        aria-disabled={isOff}
        onClick={(e) => {
          if (isOff) e.preventDefault();
        }}
        onChange={(e) => {
          // React derives change from click even when the click was canceled.
          if (!e.nativeEvent.defaultPrevented) onPick();
        }}
      />
      {name}
    </label>
  );
}

export function TicketsView({
  known,
  isStuck,
  wrong,
  canCheck,
  isChecking,
  onChoose,
  onPick,
  onCheck,
}: Props) {
  const { on = false, isLocal = false, teams = [], hasTeams = false, problem } = known ?? {};
  return (
    <>
      <h3 id="linear-heading">Tickets</h3>
      <div
        className="choices"
        role="radiogroup"
        aria-labelledby="linear-heading"
        aria-describedby="linear-about"
      >
        <Place
          id="linear-on"
          name="Linear"
          isPicked={on}
          isOff={!known || isStuck}
          onPick={() => onChoose(true)}
        />
        <Place
          id="tickets-local"
          name="On this Mac"
          isPicked={Boolean(isLocal)}
          isOff={!known}
          onPick={() => onChoose(false, true)}
        />
        <Place
          id="linear-off"
          name="None"
          isPicked={known !== null && !on && !isLocal}
          isOff={!known}
          onPick={() => onChoose(false)}
        />
      </div>
      <p id="linear-about" className="about">
        This is where a new ticket goes, and you can pick another place for each idea that you saved
        for later. With Linear, Briefs also lists the tickets that are assigned to you and not done.
        The pages only read Linear, and your EA creates a ticket only after you approve its exact
        text. A ticket on this Mac is a file in your notebook, with your own words in it, and goes
        into the git history of the notebook. Your EA makes it and keeps its state without asking
        you, and you can close it yourself in “Your tickets” on Briefs, which lists it with each
        choice here.
      </p>
      <div className="problem">
        <p role="status">{wrong}</p>
        {canCheck ? (
          <button type="button" aria-disabled={isChecking} onClick={onCheck}>
            {isChecking ? 'Checking…' : 'Check again'}
          </button>
        ) : null}
      </div>
      {on ? (
        <>
          <h4 id="linear-teams">Tickets from these teams</h4>
          <ul aria-labelledby="linear-teams">
            {teams.map((team) => (
              <li key={team.id}>
                <label className="option">
                  <input
                    type="checkbox"
                    checked={team.isPicked}
                    onChange={(e) => onPick(team.id, e.currentTarget.checked)}
                  />
                  {team.name}
                </label>
              </li>
            ))}
          </ul>
          {hasTeams || problem ? null : <p className="about">Loading your teams from Linear…</p>}
          {hasTeams && teams.length === 0 ? <p className="about">This key sees no team.</p> : null}
        </>
      ) : null}
    </>
  );
}
