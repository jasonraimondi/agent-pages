export function MoveButtonView({
  label,
  topic,
  move,
}: {
  label: string;
  topic: string;
  move: () => void;
}) {
  return (
    <button className="move" type="button" aria-label={`${label}: ${topic}`} onClick={move}>
      {label}
    </button>
  );
}
