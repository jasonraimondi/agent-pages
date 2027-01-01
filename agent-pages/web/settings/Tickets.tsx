import type { LinearProblem, Tickets as Choices } from './responses.ts';
import { TicketsView } from './Tickets.view.tsx';

function problemText(problem: LinearProblem) {
  switch (problem.kind) {
    case 'silent':
      return 'Linear does not answer.';
    case 'paused': {
      const time = new Date(problem.until).toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
      });
      return `Linear asked for a pause until ${time}.`;
    }
    case 'refused':
      return 'Linear refuses the key. Put a new one in 1Password as LINEAR_READ_KEY.';
    case 'unreadable':
      return 'The server cannot read a key for Linear. Store a read-only one in 1Password as LINEAR_READ_KEY.';
  }
}

type Props = {
  known: Choices | null;
  error: string;
  isChecking: boolean;
  onChoose: (on: boolean, isLocal?: boolean) => void;
  onPick: (team: string, isPicked: boolean) => void;
  onCheck: () => void;
};

export function Tickets({ known, error, ...actions }: Props) {
  const { on = false, problem } = known ?? {};
  const needsKey = problem?.kind === 'refused' || problem?.kind === 'unreadable';
  const wrong = error || (problem && (on || needsKey) ? problemText(problem) : '');
  return (
    <TicketsView
      known={known}
      isStuck={needsKey && !on}
      wrong={wrong}
      canCheck={Boolean(wrong && known && problem?.kind !== 'paused')}
      {...actions}
    />
  );
}
