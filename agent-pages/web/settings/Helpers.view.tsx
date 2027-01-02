import type { Vendor } from '../../src/helpers/table.ts';

type Props = {
  builders: number | undefined;
  most: number;
  vendors: {
    vendor: Vendor;
    name: string;
    state: string;
    isAllowed: boolean;
    isLeaving: boolean;
  }[];
  error: string;
  onChoose: (builders: number) => void;
  onTakeBack: (vendor: Vendor) => void;
};

export function HelpersView({ builders, most, vendors, error, onChoose, onTakeBack }: Props) {
  return (
    <>
      <h3 id="helpers-heading">Helpers</h3>
      <label className="option">
        Tasks in work at once{' '}
        <select
          id="builders"
          value={builders ?? ''}
          disabled={builders === undefined}
          aria-describedby="builders-about"
          onChange={(e) => onChoose(Number(e.currentTarget.value))}
        >
          {builders === undefined ? <option value="">…</option> : null}
          {Array.from({ length: most }, (_, i) => (
            <option key={i} value={i + 1}>
              {i + 1}
            </option>
          ))}
        </select>
      </label>
      <p id="builders-about" className="about">
        While “Work in parallel” is on for a brief, your EA starts tasks there until this many are
        in work. A task that a helper only reviews or researches does not count. While it is off,
        your EA chooses the number.
      </p>
      <h4 id="vendors-heading">Who else may read the files here</h4>
      <ul aria-labelledby="vendors-heading" aria-describedby="vendors-about">
        {vendors.map(({ vendor, name, state, isAllowed, isLeaving }) => (
          <li key={vendor} id={`vendor-${vendor}`} tabIndex={-1}>
            <div>
              {name} <span>{state}</span>
            </div>
            {isAllowed ? (
              <button
                type="button"
                aria-label={`Take back the yes for ${name}`}
                aria-disabled={isLeaving}
                onClick={() => {
                  if (!isLeaving) onTakeBack(vendor);
                }}
              >
                Take back
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <p id="vendors-about" className="about">
        Claude may always read them. These two get files only after your yes, and your EA asks you
        for it on a brief. A yes shows here once your EA has stored it. When you take a yes back, no
        new helper of that company starts here. One that works already goes on to its end.
      </p>
      <div className="problem">
        <p role="status">{error}</p>
      </div>
    </>
  );
}
