"use client";

import { useEffect, useState } from "react";
import { ageText, dateShort, daysBetween, todayInFloripa, weekday } from "@/lib/format.ts";

/** The age of the latest sample, computed in the reader's browser. A plain
 *  fact with no model behind it: it shows the gap between the sampling day and
 *  the day someone is actually deciding whether to go into the water. */
export function AgeClock({ day, time, compact = false }: { day: string; time: string; compact?: boolean }) {
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    setToday(todayInFloripa());
    const t = setInterval(() => setToday(todayInFloripa()), 60_000);
    return () => clearInterval(t);
  }, []);
  const days = today ? daysBetween(day, today) : null;
  // One line, for a card on a phone: the day of the sample and how old it is.
  if (compact) {
    return (
      <span>
        coleta de {weekday(day)}, {dateShort(day)}
        {days !== null && <> · <strong className="num">{ageText(days)}</strong></>}
      </span>
    );
  }
  const base = `Última coleta: ${weekday(day)}, ${dateShort(day)}${time ? `, ${time}` : ""}.`;
  if (!today || days === null) return <span>{base}</span>;
  return (
    <span>
      {base} Hoje é {weekday(today)}: <strong className="num">{ageText(days)}</strong>.
    </span>
  );
}
