/** A small indeterminate spinner; purely visual — the surrounding control or text names what is loading. */
export function Spinner({ size = 16 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-hidden="true" />;
}

/** A whole-area loading state with a visible, localised label. */
export function LoadingState({ label }: { label: string }) {
  return (
    <div className="loading-state" role="status">
      <Spinner size={20} />
      <span>{label}</span>
    </div>
  );
}
