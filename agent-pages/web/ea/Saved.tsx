import type { ToggleEventHandler } from 'react';
import type { Talk } from './conversation.ts';
import { clockTime } from './conversation-types.ts';
import { deliveryOf } from './ConversationParts.tsx';
import { SavedView } from './Saved.view.tsx';

type Props = { open: boolean; onToggle: ToggleEventHandler<HTMLDetailsElement> };

/** The ideas that he saved, from the stored messages, so they show without an EA. */
export function Saved(talk: Talk, { open, onToggle }: Props) {
  const view = talk.getView();
  const ideas = view?.saved ?? [];
  if (!ideas.length || !talk.linkOf()) return null;
  const choices = talk.ticketWishes();
  const rows = ideas.map((idea) => {
    const { workstream, asks, wish, text, attachments = [] } = idea;
    // Two devices that start the same idea make one message.
    const startKey = `start-${workstream}`;
    const start = talk.messages().find((m) => m.key === startKey);
    const starting = Boolean(start && !start.refused);
    const own = start ?? talk.messages().find((m) => m.workstream === workstream && m.size);
    const what = start ? 'started' : 'asked for';
    const problem = own?.refused
      ? `Not ${what}: ${own.refused}`
      : own?.failed
        ? `Not ${what} yet: ${own.failed}. Trying again…`
        : '';
    // Two devices that see the same idea make one request, also when he picked something else on each.
    const key = `ticket-${workstream}-${asks}`;
    const message = talk.messages().find((m) => m.key === key);
    const asking = Boolean(message && !message.refused);
    const wanted = choices.find(({ value }) => value === talk.pickOf(workstream)) ?? choices[0];
    function make() {
      if (wish === 'card') location.hash = encodeURIComponent(workstream);
      else if (!wish && !asking && wanted) {
        talk.post({
          key,
          workstream,
          mode: 'ticket',
          size: wanted.size,
          place: wanted.place,
          text,
          attachments,
        });
      }
    }
    return {
      idea,
      starting,
      problem,
      retrying: Boolean(own?.failed && !own.refused),
      late: idea.state !== 'sent' && talk.isLate(idea),
      delivery: `${clockTime(idea.at)} · ${idea.state === 'sent' ? 'Saved' : talk.stateText(idea)}`,
      words: idea.words?.map((line) => deliveryOf(talk, line)),
      selected: wanted?.value,
      showChoices: !wish && !asking,
      makeDisabled: asking || wish === 'asked',
      makeLabel:
        wish === 'card'
          ? 'Open its card'
          : wish
            ? 'Ticket asked for'
            : asking
              ? 'Asking…'
              : 'Make a ticket',
      onPick: (value: string) => talk.pick(workstream, value),
      onMake: make,
      onStart: () => talk.post({ key: startKey, workstream, mode: 'auto', text, attachments }),
    };
  });
  // What a new ticket starts with, for each place that this repository can have one made in.
  const howMade = view?.ticketPlaces
    ?.map(
      (place, _, { length }) =>
        ({
          linear: `A ticket ${length > 1 ? 'for Linear ' : ''}starts as a draft on this page. Nothing reaches Linear before you approve it.`,
          local: 'Your EA makes a ticket on this Mac by itself, and you can change it later.',
        })[place],
    )
    .join(' ');
  return (
    <SavedView open={open} onToggle={onToggle} choices={choices} rows={rows} howMade={howMade} />
  );
}
