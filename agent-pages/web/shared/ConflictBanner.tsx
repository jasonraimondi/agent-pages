import { ConflictBannerView } from './ConflictBanner.view.tsx';

export type ConflictProps = {
  name: string;
  newer: string;
  onKeepMine: () => void;
  onTakeTheirs: () => void;
  takeLabel?: string;
};

const SHORT_ANSWER = 120;

/** Lets the user choose between unsaved local input and a newer answer saved on another page. */
export function ConflictBanner(props: ConflictProps) {
  const line = `Newer: ${props.newer}`;
  const long = props.newer.length > SHORT_ANSWER || props.newer.includes('\n');
  const summary = long ? `${line.replace(/\s+/g, ' ').slice(0, SHORT_ANSWER)}…` : line;
  return <ConflictBannerView {...props} long={long} summary={summary} />;
}
