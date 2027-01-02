import { asWritten } from './asWritten.tsx';
import { atEnd } from './atEnd.ts';
export type Field = {
  name: 'team' | 'state' | 'person';
  label: string;
  value: string;
  shown: string;
  choices: [string, string][];
  onPick: (value: string) => void;
};
type Props = {
  field: string;
  fields: Field[];
  title: string;
  editing: boolean;
  canChange: boolean;
  leave: () => void;
  keyDown: React.KeyboardEventHandler;
  type: React.FormEventHandler<HTMLTextAreaElement>;
};
export function NewTicketView({
  field,
  fields,
  title,
  editing,
  canChange,
  leave,
  keyDown,
  type,
}: Props) {
  return (
    <>
      <div className="fields">
        {fields.map(({ name, label, value, shown, choices, onPick }) => (
          <label key={name}>
            <span className="label">{label}</span>
            {canChange ? (
              <select
                id={`${field}/${name}`}
                value={value}
                onChange={(e) => onPick(e.currentTarget.value)}
                onBlur={leave}
              >
                {choices.map(([key, text]) => (
                  <option key={key} value={key}>
                    {text}
                  </option>
                ))}
              </select>
            ) : (
              <strong>{shown}</strong>
            )}
          </label>
        ))}
      </div>
      {editing ? (
        <label key="title" className="title-line">
          <span className="label">Title</span>
          <textarea
            ref={atEnd}
            id={`${field}/title`}
            rows={Math.ceil(title.length / 25) || 1}
            value={title}
            onBlur={leave}
            onKeyDown={keyDown}
            onInput={type}
          />
        </label>
      ) : (
        <div key="shown" className="title-line">
          <span className="label">Title</span>
          {asWritten(title)}
        </div>
      )}
    </>
  );
}
