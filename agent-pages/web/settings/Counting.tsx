import { CountingView } from './Counting.view.tsx';
import type { CountingState } from './responses.ts';

const FIELD = 'AGENT_PAGES_TELEMETRY_AUTH';
const COPY =
  'In OpenObserve, make a token under IAM, Ingestion Tokens, and press “Copy Authorization header”.';
const AGAIN = 'Then turn this off and on.';

function time(at: number) {
  const date = new Date(at);
  const isToday = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(undefined, {
    ...(!isToday && { month: 'long', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });
}

function reasonOf({ delivery }: CountingState) {
  switch (delivery?.kind) {
    case 'silent':
      return 'no answer from the store.';
    case 'foreign':
      return 'what answered is no store. Check the address, and whether something asks for a login before it.';
    case 'refused':
      return `the store refused the sign-in. ${COPY} Save it in that field. ${AGAIN}`;
    case 'unreadable':
      return `1Password gave no sign-in. ${COPY} Save it as that field. ${AGAIN} If it is there, the Mac may be offline, or the server was started over SSH and cannot reach the Keychain.`;
    case 'wrongForm':
      return `the field does not hold the whole sign-in, which begins with “Basic”. ${COPY} ${AGAIN}`;
    case 'moved':
      return 'the store sent the pages on to another address, which they do not follow. Check the address.';
    case 'failed':
      return `the store answered with the error ${delivery.status}.`;
    default:
      return '';
  }
}

function stateOf(counting: CountingState | null) {
  if (!counting) return { text: 'Loading…' };
  const { on, delivery } = counting;
  if (!on || !delivery) return { text: 'Nothing is sent.' };
  if (delivery.kind === 'waiting') return { text: 'Waiting for the next use.' };
  if (delivery.kind === 'sent') return { text: `Last sent: ${time(delivery.at)}.` };
  if (delivery.kind === 'lost') {
    return { text: `The store dropped something at ${time(delivery.at)}.`, isWrong: true };
  }
  return { text: `Not sent since ${time(delivery.at)}: ${reasonOf(counting)}`, isWrong: true };
}

type Props = {
  counting: CountingState | null;
  address: string;
  error: string;
  isSaving: boolean;
  onChoose: (on: boolean) => void;
  onType: (address: string) => void;
};

export function Counting({ counting, address, error, isSaving, onChoose, onType }: Props) {
  const { text, isWrong = false } = error ? { text: error, isWrong: true } : stateOf(counting);
  return (
    <CountingView
      field={FIELD}
      isOn={(counting?.on ?? false) !== isSaving}
      isStuck={!counting || isSaving}
      address={address}
      isFixed={!counting || counting.on || isSaving}
      state={text}
      isWrong={isWrong}
      onChoose={onChoose}
      onType={onType}
    />
  );
}
