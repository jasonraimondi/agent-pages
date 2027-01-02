import type { Vendor } from '../../src/helpers/table.ts';
import { HelpersView } from './Helpers.view.tsx';
import type { Helpers as Settings } from './responses.ts';

const NAMES: Record<Vendor, string> = { openai: 'OpenAI (GPT)', google: 'Google (Gemini)' };
const UNREAD = (['openai', 'google'] as const).map((vendor) => ({
  vendor,
  isAllowed: false,
  since: undefined,
}));

function dayOf(since: string) {
  const date = new Date(since);
  const isThisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, {
    ...(!isThisYear && { year: 'numeric' }),
    month: 'short',
    day: 'numeric',
  });
}

type Props = {
  known: Settings | null;
  error: string;
  leaving: ReadonlySet<Vendor>;
  onChoose: (builders: number) => void;
  onTakeBack: (vendor: Vendor) => void;
};

export function Helpers({ known, error, leaving, onChoose, onTakeBack }: Props) {
  // The rows take their room before the server answers, so that the answer moves no other setting.
  const vendors = (known?.vendors ?? UNREAD).map(({ vendor, isAllowed, since }) => ({
    vendor,
    name: NAMES[vendor],
    isAllowed,
    isLeaving: leaving.has(vendor),
    state: !known ? '…' : !isAllowed ? 'No' : since ? `Yes, since ${dayOf(since)}` : 'Yes',
  }));
  return (
    <HelpersView
      builders={known?.builders}
      most={known?.most ?? 0}
      vendors={vendors}
      error={error}
      onChoose={onChoose}
      onTakeBack={onTakeBack}
    />
  );
}
