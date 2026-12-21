import { getWeek, getISOWeek, getISOWeekYear, startOfWeek, endOfWeek, addWeeks, setWeek } from "date-fns";

/**
 * Calcule le numéro de semaine ISO basé sur le lundi comme premier jour de la semaine
 * @param date La date pour laquelle calculer le numéro de semaine
 * @returns Le numéro de semaine ISO
 */
export function getWeekNumber(date: Date): number {
  return getWeek(date, { weekStartsOn: 1, firstWeekContainsDate: 4 }); // ISO week
}

/**
 * Retourne l'année ISO de la semaine (peut différer de l'année calendaire)
 * Par exemple: 29/12/2025 appartient à la semaine 1 de 2026
 * @param date La date pour laquelle calculer l'année de la semaine
 * @returns L'année ISO de la semaine
 */
export function getWeekYear(date: Date): number {
  return getISOWeekYear(date);
}

/**
 * Nombre de semaines ISO d'une année (52 ou 53). Le 28 décembre est toujours dans la dernière semaine ISO.
 */
export function getWeeksInIsoYear(year: number): number {
  return getISOWeek(new Date(year, 11, 28));
}

/**
 * Retourne le lundi de la semaine actuelle
 * @param date La date de référence
 * @returns Le lundi de la semaine
 */
export function getMondayOfWeek(date: Date): Date {
  return startOfWeek(date, { weekStartsOn: 1 });
}

/**
 * Retourne le dimanche de la semaine actuelle
 * @param date La date de référence
 * @returns Le dimanche de la semaine
 */
export function getSundayOfWeek(date: Date): Date {
  return endOfWeek(date, { weekStartsOn: 1 });
}

/**
 * Génère une liste des prochaines semaines à partir du lundi de la semaine actuelle
 * @param count Nombre de semaines à générer
 * @returns Liste des semaines avec leur numéro, année et date
 */
export function getNextWeeks(count: number = 12) {
  const weeks = [];
  const today = new Date();
  const mondayOfCurrentWeek = getMondayOfWeek(today);

  for (let i = 0; i < count; i++) {
    const targetDate = addWeeks(mondayOfCurrentWeek, i);
    const weekNum = getWeekNumber(targetDate);
    const year = getWeekYear(targetDate); // Utilise l'année ISO de la semaine
    weeks.push({
      week: weekNum,
      year,
      date: targetDate,
      monday: getMondayOfWeek(targetDate),
      sunday: getSundayOfWeek(targetDate)
    });
  }

  return weeks;
}

/**
 * Génère une plage de semaines couvrant pastWeeks semaines passées et futureWeeks semaines futures
 * @param pastWeeks Nombre de semaines passées à inclure
 * @param futureWeeks Nombre de semaines futures à inclure
 * @returns Liste ordonnée des semaines (passé → futur) avec numéro, année et date
 */
export function getWeeksRange(pastWeeks: number = 52, futureWeeks: number = 12) {
  const weeks = [];
  const today = new Date();
  const mondayOfCurrentWeek = getMondayOfWeek(today);
  const total = pastWeeks + futureWeeks + 1; // +1 for current week

  for (let i = -pastWeeks; i <= futureWeeks; i++) {
    const targetDate = addWeeks(mondayOfCurrentWeek, i);
    const weekNum = getWeekNumber(targetDate);
    const year = getWeekYear(targetDate);
    weeks.push({
      week: weekNum,
      year,
      date: targetDate,
      monday: getMondayOfWeek(targetDate),
      sunday: getSundayOfWeek(targetDate),
    });
  }

  return weeks;
}

/**
 * Retourne une date approximative pour une semaine et une année données
 * @param weekNumber Le numéro de semaine ISO
 * @param year L'année
 * @returns Une date dans cette semaine
 */
export function getDateFromWeekNumber(weekNumber: number, year: number): Date {
  const januaryFirst = new Date(year, 0, 1);
  const date = setWeek(januaryFirst, weekNumber, { weekStartsOn: 1 });
  return date;
}

/**
 * Formate une plage de dates de semaine (lundi - dimanche)
 * @param date La date de référence
 * @returns String formaté "DD/MM - DD/MM"
 */
export function formatWeekRange(date: Date): string {
  const monday = getMondayOfWeek(date);
  const sunday = getSundayOfWeek(date);
  
  const formatDate = (d: Date) => {
    const day = d.getDate().toString().padStart(2, '0');
    const month = (d.getMonth() + 1).toString().padStart(2, '0');
    return `${day}/${month}`;
  };
  
  return `${formatDate(monday)} - ${formatDate(sunday)}`;
}

/**
 * Formate une plage de dates de semaine à partir d'un numéro de semaine et d'une année
 * @param weekNumber Le numéro de semaine ISO
 * @param year L'année
 * @returns String formaté "DD/MM - DD/MM"
 */
export function formatWeekRangeFromNumber(weekNumber: number, year: number): string {
  const date = getDateFromWeekNumber(weekNumber, year);
  return formatWeekRange(date);
}

