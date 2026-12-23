import { useLayoutEffect, useRef, type ReactNode } from "react";
export type Appearance = { seed: number; hue: number };
export function Identity({
  id,
  label,
  appearance,
}: {
  id: number;
  label: string;
  appearance?: Appearance;
}) {
  const seed = appearance?.seed ?? id;
  const hue = appearance?.hue ?? Math.abs(id * 137) % 360;
  return (
    <span className="identity">
      <svg
        width="34"
        height="34"
        aria-hidden="true"
        viewBox="0 0 7 7"
        shapeRendering="crispEdges"
      >
        <rect width="7" height="7" fill={`hsl(${hue} 70% 92%)`} />
        {Array.from({ length: 25 }, (_, i) => {
          const x = i % 5,
            y = Math.floor(i / 5);
          return (
            (y === 2
              ? x % 2 === 0
              : Math.sin(seed * 79 + Math.min(x, 4 - x) * 13 + y * 29) > 0) && (
              <rect
                key={i}
                x={x + 1}
                y={y + 1}
                width="1"
                height="1"
                fill={`hsl(${hue} 60% 35%)`}
              />
            )
          );
        })}
      </svg>
      {label}
    </span>
  );
}
export function Inspector({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={close}>
      <header>
        <h2>{title}</h2>
        <button onClick={close}>Close</button>
      </header>
      {children}
    </dialog>
  );
}
export function ResourceTable<T extends { id: number }>({
  items,
  row,
}: {
  items: T[];
  row: (item: T) => ReactNode;
}) {
  return items.length ? (
    <ul>
      {items.map((item) => (
        <li key={item.id}>{row(item)}</li>
      ))}
    </ul>
  ) : (
    <p>No records to show.</p>
  );
}
