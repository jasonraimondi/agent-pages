export function GoButtonView({
  label,
  result,
  onGo,
}: {
  label: string;
  result: string | null;
  onGo: () => void;
}) {
  return (
    <button className="go" type="button" title={`Go to ${label}`} onClick={onGo}>
      {result ?? 'Go to session'}
    </button>
  );
}
