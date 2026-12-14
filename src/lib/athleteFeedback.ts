const ATHLETE_FEEDBACK_FIELDS = [
  "sportif_rpe",
  "sportif_comment",
  "sportif_feedback_at",
  "skipped",
  "serie_rpe_details",
  "linked_strava_activity_id",
  "cardio_duration",
  "cardio_distance",
  "cardio_avg_heart_rate",
  "actual_distance_km",
  "actual_duration_minutes",
  "actual_pace_min_per_km",
  "actual_avg_heart_rate",
  "actual_max_heart_rate",
  "actual_cadence",
  "actual_elevation_gain",
  "actual_calories",
  "actual_heart_rate_zones",
] as const;

/** Retire les retours de l'athlète : sans ça, un exercice copié est considéré comme déjà fait. */
export function stripAthleteFeedback<T extends object>(exercise: T): T {
  const copy = { ...exercise } as Record<string, unknown>;
  ATHLETE_FEEDBACK_FIELDS.forEach((field) => delete copy[field]);
  return copy as T;
}
