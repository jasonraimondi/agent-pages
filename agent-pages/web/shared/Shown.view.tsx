export function ShownView({ reload }: { reload: () => void }) {
  return (
    <div role="alert">
      This part of the page could not be shown.{' '}
      <button type="button" onClick={reload}>
        Reload
      </button>
    </div>
  );
}
