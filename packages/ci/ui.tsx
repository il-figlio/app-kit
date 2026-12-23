import { paths } from "./icons.ts";
import type { ReactNode } from "react";
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Tag({
  state,
  label = state,
}: {
  state: keyof typeof paths;
  label?: string;
}) {
  return (
    <span className={"tag " + state}>
      <Icon name={state} />
      {label}
    </span>
  );
}
export function Title({
  title,
  sub,
  children,
}: {
  title: string;
  sub: string;
  children?: ReactNode;
}) {
  return (
    <div className="title flex">
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      <div className="ci-actions">{children}</div>
    </div>
  );
}
export function Stats({ values }: { values: Record<string, string | number> }) {
  return (
    <div className="values flex">
      {Object.entries(values).map(([label, value]) => (
        <div className="stat" key={label}>
          <small>{label}</small>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}
export const time = (n: number) =>
  n < 60
    ? `${n}s`
    : `${Math.floor(n / 60)}m ${String(n % 60).padStart(2, "0")}s`;
export const money = (n: number) => "$" + n.toFixed(2);
export const percent = (n: number, d: number) =>
  d ? `${((100 * n) / d).toFixed(1)}%` : "—";
