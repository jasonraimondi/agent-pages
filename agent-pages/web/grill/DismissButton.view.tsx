export function DismissButtonView({
  confirming,
  topic,
  onClick,
}: {
  confirming: boolean;
  topic: string;
  onClick: () => void;
}) {
  return (
    <button
      className="dismiss"
      type="button"
      data-confirm={confirming ? '' : null}
      aria-label={
        confirming ? `Confirm removing ${topic} from the list` : `Remove ${topic} from the list`
      }
      title={confirming ? 'Click again to remove from the list' : 'Remove from the list'}
      onClick={onClick}
    >
      {confirming ? 'Remove?' : '×'}
    </button>
  );
}
