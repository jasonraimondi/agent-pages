import { peopleOf, writeTicket } from '../../new-ticket.mjs';
import type { BriefQuestion } from '../../ea/brief.ts';
import { NewTicketView, type Field } from './NewTicket.view.tsx';
export type Ticket = Parameters<typeof writeTicket>[0];
type Props = {
  field: string;
  teams: Extract<BriefQuestion['draft'], { title: string }>['teams'];
  ticket: Ticket;
  editing: boolean;
  canChange: boolean;
  change: (text: string, delay: number) => void;
  leave: () => void;
};
/** The parts of a new ticket. He changes the team, the state and the person right here, and the title and the text while `editing`. */
export function NewTicket({ field, teams, ticket, editing, canChange, change, leave }: Props) {
  const team = teams.find(({ key }) => key === ticket.team);
  const put = (values: Partial<Ticket>, delay = 0) =>
    change(writeTicket({ ...ticket, ...values }), delay);
  function pickTeam(key: string) {
    const next = teams.find((one) => one.key === key);
    if (!next) return;
    put({
      team: key,
      state: next.states.includes(ticket.state) ? ticket.state : next.states[0],
      person: peopleOf(next).includes(ticket.person) ? ticket.person : peopleOf(next)[0],
    });
  }

  const pick = (
    name: Field['name'],
    label: string,
    choices: [string, string][],
    onPick: (value: string) => void,
  ): Field => {
    const value = ticket[name];
    // A newer draft can lack what he picked, and Submit then asks him to pick again.
    const found = choices.find(([key]) => key === value);
    const shown = found?.[1] ?? `${value} (no longer offered)`;
    return {
      name,
      label,
      value,
      shown,
      choices: found ? choices : [[value, shown], ...choices],
      onPick,
    };
  };
  const plain = (names: string[]): [string, string][] => names.map((name) => [name, name]);
  const fields = [
    pick(
      'team',
      'Team',
      teams.map(({ key, name }) => [key, `${name} (${key})`]),
      pickTeam,
    ),
    pick('state', 'State', plain(team?.states ?? []), (state) => put({ state })),
    pick('person', 'Assigned to', plain(peopleOf(team)), (person) => put({ person })),
  ];
  function keyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') e.preventDefault();
  }
  return (
    <NewTicketView
      field={field}
      fields={fields}
      title={ticket.title}
      editing={editing}
      canChange={canChange}
      leave={leave}
      keyDown={keyDown}
      type={(e) => put({ title: e.currentTarget.value.replace(/[\n\t]/g, ' ') }, 600)}
    />
  );
}
