export function AppKitMark({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      aria-hidden="true"
      fill="currentColor"
    >
      <path d="M10 0h8v9h-8zM0 10h9v8H0zm19 0h9v8h-9zm-9 9h8v9h-8zM11 11h6v6h-6z" />
    </svg>
  );
}
