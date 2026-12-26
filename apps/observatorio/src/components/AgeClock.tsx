"use client";

import { useEffect, useState } from "react";
import { ageText, dateShort, daysBetween, todayInFloripa, weekday } from "@/lib/format.ts";

/** The age of the latest sample, computed in the reader's browser. A plain
 *  fact with no model behind it: it shows the gap between the sampling day and
 *  the day someone is actually deciding whether to go into the water. */
export function AgeClock({ day, time }: { day: string; time: string }) {
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    setToday(todayInFloripa());
    const t = setInterval(() => setToday(todayInFloripa()), 60_000);
    return () => clearInterval(t);
  }, []);
  const base = `Última coleta: ${weekday(day)}, ${dateShort(day)}${time ? `, ${time}` : ""}.`;
  if (!today) return <span>{base}</span>;
  const days = daysBetween(day, today);
  return (
    <span>
      {base} Hoje é {weekday(today)}: <strong className="num">{ageText(days)}</strong>.
    </span>
  );
}
