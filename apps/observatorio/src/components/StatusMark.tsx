import type { LocationClass, Listed, StatusName } from "@/lib/types.ts";

export const STATUS_COLOR: Record<StatusName | "none", string> = { propria: "#56b4e9", impropria: "#d55e00", indeterminado: "#8e9aa8", none: "#6b7785" };

/** A point's marker. Shape carries the official status, so colour is never the
 *  only signal: circle = própria, diamond = imprópria, ring = no status.
 *  A point that is not a beach site carries a notch; a complementary point is hollow. */
export function markPath(status: StatusName | "none", r: number): string {
  if (status === "impropria") return `M0 ${-r * 1.25} L${r * 1.25} 0 L0 ${r * 1.25} L${-r * 1.25} 0 Z`;
  return `M${-r} 0 a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0 Z`;
}

export function Mark({ status, cls = "praia", listed = "main", r = 6, selected = false, dim = 1 }: { status: StatusName | "none"; cls?: LocationClass; listed?: Listed; r?: number; selected?: boolean; dim?: number }) {
  const color = STATUS_COLOR[status];
  const open = status === "indeterminado" || status === "none" || listed === "complementar";
  return (
    <g opacity={dim}>
      {selected && <circle r={r * 2.3} fill="none" stroke="#ffffff" strokeWidth={r * 0.22} opacity={0.9} />}
      <path d={markPath(status, r)} fill={open ? "#04070d" : color} stroke={color} strokeWidth={open ? r * 0.42 : r * 0.18} strokeDasharray={listed === "complementar" ? `${r * 0.6} ${r * 0.45}` : undefined} />
      {cls !== "praia" && <circle r={r * 0.34} fill={open ? color : "#04070d"} />}
    </g>
  );
}

export function StatusBadge({ status }: { status: StatusName | "none" }) {
  const label = status === "propria" ? "PRÓPRIA" : status === "impropria" ? "IMPRÓPRIA" : status === "indeterminado" ? "INDETERMINADA" : "SEM CONDIÇÃO";
  return (
    <span className={`status ${status}`}>
      <svg width="16" height="16" viewBox="-9 -9 18 18" aria-hidden="true">
        <Mark status={status} r={5.5} />
      </svg>
      {label}
    </span>
  );
}
