"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/** The sections behind one button, for a screen too narrow to list them. On a
 *  phone the header is one row, so the scene below it keeps its height. The
 *  list closes on a choice, on a tap outside it, and on Escape. */
export function NavMenu({ items, current }: { items: readonly (readonly [string, string])[]; current: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const here = items.find(([href]) => href === current)?.[1];
  return (
    <div className="menu" ref={ref}>
      <button className="menu-btn" aria-expanded={open} aria-controls="menu-list" onClick={() => setOpen(!open)}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path d={open ? "M4 4 L14 14 M14 4 L4 14" : "M2 5 H16 M2 9 H16 M2 13 H16"} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        </svg>
        <span>{open ? "Fechar" : (here ?? "Menu")}</span>
      </button>
      {open && (
        <nav id="menu-list" className="menu-list" aria-label="Seções">
          {items.map(([href, label]) => (
            <Link key={href} href={href} aria-current={current === href ? "page" : undefined} onClick={() => setOpen(false)}>
              {label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
