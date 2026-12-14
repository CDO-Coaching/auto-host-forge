import { differenceInCalendarDays, parseISO } from "date-fns";

export interface MesoSummary {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  color?: string | null;
  objective?: string | null;
}

export interface MesoTransition {
  finished: MesoSummary;
  current: MesoSummary | null;
  upcoming: MesoSummary | null;
}

// Rattrapage : le rappel reste dû si le coach n'ouvre pas la page le jour même
export const MESO_REMINDER_WINDOW_DAYS = 14;

/** Dernier mésocycle terminé récemment et celui qui prend la suite (dates au format yyyy-MM-dd). */
export function getMesoTransition(mesocycles: MesoSummary[], today: string): MesoTransition | null {
  const finished = mesocycles
    .filter((m) => m.end_date < today)
    .sort((a, b) => b.end_date.localeCompare(a.end_date))[0];
  if (!finished) return null;
  if (differenceInCalendarDays(parseISO(today), parseISO(finished.end_date)) > MESO_REMINDER_WINDOW_DAYS) return null;

  const current = mesocycles
    .filter((m) => m.start_date <= today && m.end_date >= today)
    .sort((a, b) => b.start_date.localeCompare(a.start_date))[0] ?? null;
  const upcoming = current
    ? null
    : mesocycles
        .filter((m) => m.start_date > today)
        .sort((a, b) => a.start_date.localeCompare(b.start_date))[0] ?? null;

  return { finished, current, upcoming };
}
