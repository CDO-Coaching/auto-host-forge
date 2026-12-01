import { useState, useRef, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ExerciseCombobox } from "@/components/ExerciseCombobox";
import { CardioStepBuilder, CardioData } from "@/components/CardioStepBuilder";
import { parseDurationInput, formatDurationSec } from "@/lib/formatDuration";
import { HeartRateZonesBar } from "@/components/HeartRateZonesBar";
import { RECUP_OPTIONS } from "@/lib/groqVoiceCommand";
import { formatWeekRange } from "@/lib/weekUtils";
import { calculateCardioMetrics, formatCardioSessionDuration } from "@/lib/cardioCalculations";
import { calculateSessionDuration, formatSessionDuration } from "@/lib/sessionDurationCalculator";
import { unitModeOf, unitLabel, unitChip, unitPlaceholder, unitStep, unitSuffix, formatMeasure } from "@/lib/exerciseUnit";
import { cn } from "@/lib/utils";
import {
  ChevronLeft, ChevronRight, Plus, Dumbbell, Heart, Zap,
  Trash2, ChevronDown, ChevronUp, Save, X, Copy, ClipboardPaste, MessageSquare, Link2, Unlink, Lock, StickyNote, ExternalLink,
  Timer, UserPlus, CalendarRange, Bike, Waves,
} from "lucide-react";

// ─── Types (miroir de ClientDetail) ──────────────────────────────────────────

interface Session {
  id: number;
  name: string;
  isExpanded: boolean;
  session_type: "renfo" | "cardio" | "recup";
  coach_note?: string | null;
  garmin_link?: string | null;
  manual_duration_minutes?: number | null;
  athlete_session_rpe?: number | null;
  athlete_session_comment?: string | null;
}

interface SerieDetail {
  reps: string;
  charge: string;
  rpe: string;
  tempo: string;
  commentaire: string;
  recuperation?: string;
}

interface Exercise {
  id: number;
  exercice: string;
  recuperation: string;
  reps: string;
  series: string;
  charge: string;
  rpe: string;
  tempo: string;
  commentaire: string;
  cardio_sport?: "course" | "natation" | "velo" | "yoga" | "hiit" | "";
  cardio_content?: string;
  cardio_pace?: string;
  serie_details?: SerieDetail[] | string;
  super_set_group?: string | null;
  is_duration?: boolean;
  is_distance?: boolean;
  coach_note?: string | null;
  [key: string]: unknown;
}

interface WeekOption {
  week: number;
  year: number;
  monday: Date;
}

interface LibraryExercise {
  id: string;
  name: string;
  muscle_principal?: string | null;
  muscles_second?: string[] | null;
  [key: string]: unknown;
}

interface ExerciseFeedback {
  sportif_rpe?: string | null;
  sportif_comment?: string | null;
  skipped?: boolean;
  serie_rpe_details?: { rpe: number | null; actual_reps?: string | null; actual_charge?: string | null; modification_type?: "failure" | "too_easy" | null }[] | null;
}

interface MobileProgViewProps {
  sessions: Session[];
  sessionExercises: Record<number, Exercise[]>;
  selectedWeekToProgram: { week: number; year: number };
  availableWeeks: WeekOption[];
  isValidated: boolean;
  libraryExercises: LibraryExercise[];
  onWeekChange: (week: number, year: number) => void;
  onCreateSession: (type: "renfo" | "cardio" | "recup", cardioSport?: "course" | "velo" | "natation") => void;
  onDeleteSession: (sessionId: number, e: React.MouseEvent) => void;
  onAddExercise: (sessionId: number) => void;
  onDeleteExercise: (sessionId: number, exerciseId: number) => void;
  onExerciseChange: (sessionId: number, exerciseId: number, field: string, value: string) => void;
  onSerieDetailChange: (sessionId: number, exerciseId: number, serieIndex: number, field: string, value: string) => void;
  onToggleSuperSet?: (sessionId: number, exerciseId: number) => void;
  onSessionNoteChange?: (sessionId: number, note: string) => void;
  onSave: () => void;
  onUnvalidate?: () => void;
  isSaving?: boolean;
  allowAddExercises?: boolean;
  onToggleAllowAddExercises?: (value: boolean) => void;
  hasPreviousWeeks?: boolean;
  onCopyPreviousWeek?: () => void;
  onOpenCopyDialog?: () => void;
  onCopySession?: (sessionId: number) => void;
  onPasteSession?: () => void;
  onSessionDurationChange?: (sessionId: number, minutes: number | null) => void;
  clipboardSessionName?: string | null;
  athleteVma?: number | null;
  athleteFcMax?: number | null;
  athleteFcRepos?: number | null;
  copiedWeekFeedback?: Record<string, ExerciseFeedback>;
  onShowFeedback?: () => void;
  hasFeedback?: boolean;
  autoOpenExercise?: { sessionId: number; exerciseId: number } | null;
  onAutoOpenConsumed?: () => void;
}

function getSerieDetailsArray(value: SerieDetail[] | string | undefined): SerieDetail[] {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try { const p = JSON.parse(value as string); return Array.isArray(p) ? p : []; } catch { return []; }
}

/** Durée estimée d'une séance en secondes (override coach prioritaire, sinon cardio via allure, sinon renfo via calculateur). */
function sessionDurationSeconds(session: Session, exercises: Exercise[], vma?: number | null): number | null {
  if (session.manual_duration_minutes != null) return session.manual_duration_minutes * 60;
  if (session.session_type === "cardio") {
    let sec = 0;
    for (const ex of exercises) {
      if (!ex.cardio_content) continue;
      try {
        const parsed = JSON.parse(ex.cardio_content);
        const data = Array.isArray(parsed) ? { steps: parsed, blocks: [] } : parsed;
        sec += calculateCardioMetrics(data, vma ?? null).totalDurationMinutes * 60;
      } catch { /* ignore */ }
    }
    return sec > 0 ? sec : null;
  }
  if (exercises.length > 0) return calculateSessionDuration(exercises as any);
  return null;
}

/** Formate une durée en secondes → "1h05" / "45 min". */
function formatShortDuration(totalSec: number): string {
  const totalMin = Math.round(totalSec / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m === 0 ? `${h}h` : `${h}h${m.toString().padStart(2, "0")}`;
}

// ─── Helper ───────────────────────────────────────────────────────────────────

const SESSION_TYPE_CONFIG = {
  renfo: { label: "Renfo", color: "bg-primary/20 text-primary border-primary/30", icon: Dumbbell, createLabel: "Renforcement", emoji: "🏋️", accent: "before:bg-primary", dot: "bg-primary" },
  cardio: { label: "Cardio", color: "bg-blue-500/20 text-blue-400 border-blue-500/30", icon: Heart, createLabel: "Cardio", emoji: "🏃", accent: "before:bg-blue-500", dot: "bg-blue-500" },
  recup: { label: "Mobilité", color: "bg-green-500/20 text-green-400 border-green-500/30", icon: Zap, createLabel: "Mobilité", emoji: "🧘", accent: "before:bg-green-500", dot: "bg-green-500" },
} as const;

// ─── Stepper +/- réutilisable ─────────────────────────────────────────────────

function Stepper({ label, value, onChange, step = 1, min = 0, max, freeText = false }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  step?: number;
  min?: number;
  max?: number;
  /** Si true : input texte libre, les boutons +/- incrémentent seulement si la valeur est numérique */
  freeText?: boolean;
}) {
  const dec = () => {
    const cur = parseFloat(value);
    if (isNaN(cur)) return;
    const next = Math.max(min, cur - step);
    onChange(String(next % 1 === 0 ? next : next.toFixed(1)));
  };
  const inc = () => {
    const cur = parseFloat(value) || 0;
    const next = max != null ? Math.min(max, cur + step) : cur + step;
    onChange(String(next % 1 === 0 ? next : next.toFixed(1)));
  };
  return (
    <div className="space-y-1.5">
      <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">{label}</label>
      <div className="flex items-center gap-2">
        <button type="button"
          className="h-11 w-11 rounded-xl border border-border bg-secondary flex items-center justify-center text-xl font-bold shrink-0 active:bg-muted"
          onClick={dec}>−</button>
        <Input
          type={freeText ? "text" : "number"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="flex-1 h-11 text-center text-base font-semibold"
        />
        <button type="button"
          className="h-11 w-11 rounded-xl border border-border bg-secondary flex items-center justify-center text-xl font-bold shrink-0 active:bg-muted"
          onClick={inc}>+</button>
      </div>
    </div>
  );
}

// ─── Éditeur inline exercice renfo (pas de Sheet imbriqué) ────────────────────

function RenfoExerciseRow({
  exercise, sessionId, isValidated, libraryExercises, feedback, onChange, onSerieDetailChange, onDelete, autoOpen, onAutoOpened,
}: {
  exercise: Exercise;
  sessionId: number;
  isValidated: boolean;
  libraryExercises: LibraryExercise[];
  feedback?: ExerciseFeedback | null;
  onChange: (field: string, value: string) => void;
  onSerieDetailChange: (serieIndex: number, field: string, value: string) => void;
  onDelete: () => void;
  autoOpen?: boolean;
  onAutoOpened?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  // Ouvre automatiquement l'éditeur (ex. 1er exercice d'une séance créée)
  useEffect(() => { if (autoOpen) { setExpanded(true); onAutoOpened?.(); } }, [autoOpen]);
  const [seriesOpen, setSeriesOpen] = useState(false); // détail des séries fermé par défaut
  // Glissé vers la gauche pour révéler "Supprimer"
  const REVEAL = 88;
  const [dragX, setDragX] = useState(0);
  const startX = useRef(0);
  const baseX = useRef(0);
  const moved = useRef(false);

  const onTouchStart = (e: React.TouchEvent) => {
    startX.current = e.touches[0].clientX;
    baseX.current = dragX;
    moved.current = false;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const delta = e.touches[0].clientX - startX.current;
    if (Math.abs(delta) > 6) moved.current = true;
    setDragX(Math.max(-REVEAL, Math.min(0, baseX.current + delta)));
  };
  const onTouchEnd = () => {
    setDragX(dragX < -REVEAL / 2 ? -REVEAL : 0);
  };
  const onHeaderClick = () => {
    if (moved.current) return;        // c'était un glissé, pas un tap
    if (dragX < 0) { setDragX(0); return; } // referme si ouvert
    setExpanded((v) => !v);
  };

  const summary = [
    exercise.series && `${exercise.series}×`,
    exercise.reps && formatMeasure(exercise.reps, unitModeOf(exercise)),
    exercise.charge && `${exercise.charge}kg`,
    exercise.rpe && `RPE ${exercise.rpe}`,
  ].filter(Boolean).join(" · ");

  return (
    <div className="border-b border-border/30 last:border-0">
      {/* Zone glissable : le bouton Supprimer est révélé derrière */}
      <div className="relative overflow-hidden">
        {!isValidated && (
          <button
            onClick={() => { onDelete(); setDragX(0); }}
            className="absolute inset-y-0 right-0 flex items-center justify-center gap-1 bg-destructive px-4 text-destructive-foreground"
            style={{ width: REVEAL }}
            aria-label="Supprimer l'exercice"
          >
            <Trash2 className="h-4 w-4" />
            <span className="text-xs font-medium">Suppr.</span>
          </button>
        )}
        {/* En-tête de l'exercice — tap pour expand, glissé gauche pour supprimer */}
        <div
          className="relative flex items-center gap-3 bg-background px-4 py-3 active:bg-muted/40 cursor-pointer"
          style={{ transform: `translateX(${dragX}px)`, transition: dragX === 0 || dragX === -REVEAL ? "transform 0.2s ease" : "none", touchAction: "pan-y" }}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onClick={onHeaderClick}
        >
          <div className="flex-1 min-w-0">
            <p className={cn("font-medium text-sm truncate", feedback?.skipped && "line-through text-muted-foreground")}>
              {exercise.exercice || <span className="text-muted-foreground italic">Sans nom</span>}
            </p>
            {summary && <p className="text-xs text-muted-foreground mt-0.5">{summary}</p>}
            {feedback && (
              <div className="mt-1 text-[10px] bg-primary/10 border-l-2 border-primary/50 rounded-r px-1.5 py-0.5">
                {feedback.skipped ? (
                  <span className="text-destructive font-medium">⚠️ Non fait</span>
                ) : (
                  <span className="text-muted-foreground inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    {(() => {
                      const details = (feedback.serie_rpe_details || []).filter(Boolean);
                      const hasFailure = details.some((d) => d.modification_type === "failure");
                      const hasTooEasy = details.some((d) => d.modification_type === "too_easy");
                      if (!hasFailure && !hasTooEasy) return null;
                      return (
                        <span className={cn("inline-flex items-center rounded px-1 font-semibold", hasFailure ? "bg-red-500/15 text-red-600" : "bg-blue-500/15 text-blue-600")}>
                          {hasFailure ? "⬇ échec" : "⬆ ajusté"}
                        </span>
                      );
                    })()}
                    {feedback.sportif_rpe && <span>RPE réel: <b className="text-foreground">{feedback.sportif_rpe}</b></span>}
                    {feedback.sportif_comment && <span className="italic">"{feedback.sportif_comment}"</span>}
                  </span>
                )}
              </div>
            )}
          </div>
          {expanded ? (
            <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" />
          ) : (
            <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
          )}
        </div>
      </div>

      {/* Fenêtre d'édition de l'exercice */}
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="max-w-md w-[96vw] max-h-[90vh] overflow-y-auto rounded-2xl p-4 gap-0" style={{ paddingTop: "max(1rem, env(safe-area-inset-top))" }}>
          <DialogHeader className="text-left mb-3 sticky -top-4 z-10 bg-background -mx-4 px-4 pt-1 pb-2 border-b border-border/40">
            <div className="flex items-center gap-2 pr-9">
              <DialogTitle className="text-base truncate flex-1">{exercise.exercice || "Exercice"}</DialogTitle>
              <Button onClick={() => setExpanded(false)} size="sm" className="h-8 px-4 rounded-lg shrink-0">
                Valider
              </Button>
            </div>
          </DialogHeader>
          <div className="space-y-4">
          {/* Nom */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Exercice</label>
            <ExerciseCombobox
              value={exercise.exercice}
              onChange={(v) => onChange("exercice", v)}
              exercises={libraryExercises}
              disabled={isValidated}
            />
          </div>

          {/* Steppers 2 colonnes */}
          <div className="grid grid-cols-2 gap-3 rounded-2xl border border-border/40 bg-secondary/30 p-3">
            {/* Reps / Durée / Distance / Calories — toggle 4 modes (à gauche) */}
            {(() => {
              const mode = unitModeOf(exercise);
              const unitHint = mode === "duration" ? " (sec)" : mode === "distance" ? " (m)" : mode === "calories" ? " (kcal)" : "";
              const step = unitStep(mode);
              const setMode = (m: typeof mode) => {
                onChange("is_duration", m === "duration" ? "true" : "false");
                onChange("is_distance", m === "distance" ? "true" : "false");
                onChange("is_calories", m === "calories" ? "true" : "false");
              };
              const cycleMode = () => {
                const next = mode === "reps" ? "duration" : mode === "duration" ? "distance" : mode === "distance" ? "calories" : "reps";
                setMode(next);
              };
              return (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">
                      {unitLabel(mode)}{unitHint}
                    </label>
                    {!isValidated && (
                      <button type="button" onClick={cycleMode}
                        className={cn("text-[9px] font-bold rounded-full px-2 py-0.5 border transition-colors",
                          mode !== "reps" ? "bg-primary/20 text-primary border-primary/40" : "bg-secondary text-muted-foreground border-border/50")}>
                        {unitChip(mode)}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button"
                      className="h-11 w-11 rounded-xl border border-border bg-secondary flex items-center justify-center text-xl font-bold shrink-0 active:bg-muted"
                      onClick={() => { const cur = parseFloat(exercise.reps) || 0; if (cur > 0) onChange("reps", String(cur - step)); }}
                      disabled={isValidated}>−</button>
                    <Input
                      type="text"
                      value={exercise.reps}
                      onChange={(e) => onChange("reps", e.target.value)}
                      onBlur={(e) => { if (mode === "duration") { const parsed = parseDurationInput(e.target.value); if (parsed !== e.target.value) onChange("reps", parsed); } }}
                      className="flex-1 h-11 text-center text-base font-semibold"
                      placeholder={unitPlaceholder(mode)}
                      disabled={isValidated}
                    />
                    <button type="button"
                      className="h-11 w-11 rounded-xl border border-border bg-secondary flex items-center justify-center text-xl font-bold shrink-0 active:bg-muted"
                      onClick={() => { const cur = parseFloat(exercise.reps) || 0; onChange("reps", String(cur + step)); }}
                      disabled={isValidated}>+</button>
                  </div>
                </div>
              );
            })()}

            {/* Séries (à droite) */}
            <Stepper label="Séries" value={exercise.series} onChange={(v) => onChange("series", v)} step={1} min={1} />

            <Stepper label="Charge (kg)" value={exercise.charge} onChange={(v) => onChange("charge", v)} step={2.5} min={0} freeText />
            <Stepper label="RPE" value={exercise.rpe} onChange={(v) => onChange("rpe", v)} step={0.5} min={1} max={10} />
          </div>

          {/* Par côté (unilatéral) */}
          <label className="flex items-center gap-3 rounded-xl border border-border/50 bg-card/40 px-3.5 py-2.5">
            <span className="flex-1 text-sm">Par côté <span className="text-muted-foreground text-xs">(unilatéral)</span></span>
            <Switch checked={!!(exercise as any).per_side} onCheckedChange={(c) => onChange("per_side", c === true)} disabled={isValidated} />
          </label>

          {/* Récupération */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Récupération</label>
            <Select value={exercise.recuperation || "0s"} onValueChange={(v) => onChange("recuperation", v)} disabled={isValidated}>
              <SelectTrigger className="h-11">
                <SelectValue placeholder="Récupération" />
              </SelectTrigger>
              <SelectContent>
                {RECUP_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Tempo */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Tempo</label>
            <Input value={exercise.tempo} onChange={(e) => onChange("tempo", e.target.value)}
              placeholder="Ex: 3010" className="h-11 text-center font-mono" disabled={isValidated} />
          </div>

          {/* ── Séries individualisées ──────────────────────────── */}
          {(() => {
            const existing = getSerieDetailsArray(exercise.serie_details);
            const count = existing.length >= 2 ? existing.length : (parseInt(exercise.series || "0", 10) || 0);
            if (count < 2) return null;
            // Si pas encore détaillées, on part du nombre de séries (les modifs les matérialisent)
            const details = existing.length >= 2
              ? existing
              : Array.from({ length: count }, () => ({ reps: "", charge: "", rpe: "", tempo: "", commentaire: "" }));
            return (
              <>
                <button
                  type="button"
                  onClick={() => setSeriesOpen(true)}
                  className="flex w-full items-center gap-2 py-1"
                >
                  <div className="h-px flex-1 bg-border/60" />
                  <span className="flex items-center gap-1 text-[10px] font-semibold text-primary uppercase tracking-wide">
                    <ChevronDown className="h-3.5 w-3.5 -rotate-90" />
                    Afficher les {count} séries
                  </span>
                  <div className="h-px flex-1 bg-border/60" />
                </button>
                <Dialog open={seriesOpen} onOpenChange={setSeriesOpen}>
                  <DialogContent className="max-w-md w-[96vw] max-h-[88vh] overflow-y-auto rounded-2xl p-4 gap-0" style={{ paddingTop: "max(1rem, env(safe-area-inset-top))" }}>
                    <DialogHeader className="text-left mb-3">
                      <DialogTitle className="text-base pr-8 truncate">Séries — {exercise.exercice || "Exercice"}</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3">
                  {details.map((serie, si) => (
                    <div key={si} className="rounded-xl border border-primary/20 bg-primary/5 p-3 space-y-2">
                      <p className="text-xs font-bold text-primary">Série {si + 1}</p>
                      <div className="grid grid-cols-3 gap-2">
                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">{unitLabel(unitModeOf(exercise))}</label>
                          <Input
                            type="text"
                            value={serie.reps || ""}
                            onChange={(e) => onSerieDetailChange(si, "reps", e.target.value)}
                            placeholder={exercise.reps || "—"}
                            className="h-10 text-center text-sm font-semibold"
                            disabled={isValidated}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Charge</label>
                          <Input
                            type="text"
                            value={serie.charge || ""}
                            onChange={(e) => onSerieDetailChange(si, "charge", e.target.value)}
                            placeholder={exercise.charge || "kg"}
                            className="h-10 text-center text-sm font-semibold"
                            disabled={isValidated}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">RPE</label>
                          <Input
                            type="text"
                            value={serie.rpe || ""}
                            onChange={(e) => onSerieDetailChange(si, "rpe", e.target.value)}
                            placeholder={exercise.rpe || "—"}
                            className="h-10 text-center text-sm font-semibold"
                            disabled={isValidated}
                          />
                        </div>
                      </div>
                      {(serie.tempo !== undefined || serie.commentaire !== undefined) && (
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Tempo</label>
                            <Input
                              type="text"
                              value={serie.tempo || ""}
                              onChange={(e) => onSerieDetailChange(si, "tempo", e.target.value)}
                              placeholder="3010"
                              className="h-9 text-center text-xs font-mono"
                              disabled={isValidated}
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Note</label>
                            <Input
                              type="text"
                              value={serie.commentaire || ""}
                              onChange={(e) => onSerieDetailChange(si, "commentaire", e.target.value)}
                              placeholder="…"
                              className="h-9 text-xs"
                              disabled={isValidated}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                    </div>
                    <Button onClick={() => setSeriesOpen(false)} className="mt-4 w-full h-12 rounded-xl text-base font-semibold">
                      Valider
                    </Button>
                  </DialogContent>
                </Dialog>
              </>
            );
          })()}

          {/* Commentaire global */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Commentaire</label>
            <Input value={exercise.commentaire} onChange={(e) => onChange("commentaire", e.target.value)}
              placeholder="Consignes…" className="h-11" disabled={isValidated} />
          </div>

          {/* Note privée coach */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-[10px] font-semibold text-primary uppercase tracking-wide">
              <StickyNote className="h-3.5 w-3.5" /> Note privée (coach)
            </label>
            <Input value={exercise.coach_note || ""} onChange={(e) => onChange("coach_note", e.target.value)}
              placeholder="Invisible au sportif, copiée avec la semaine…" className="h-11" />
          </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Couleurs superset ────────────────────────────────────────────────────────

const SUPERSET_COLORS = [
  { border: "border-orange-400", bg: "bg-orange-400/10", text: "text-orange-400", badge: "bg-orange-400/20 text-orange-400 border-orange-400/40", dot: "bg-orange-400" },
  { border: "border-purple-400", bg: "bg-purple-400/10", text: "text-purple-400", badge: "bg-purple-400/20 text-purple-400 border-purple-400/40", dot: "bg-purple-400" },
  { border: "border-cyan-400",   bg: "bg-cyan-400/10",   text: "text-cyan-400",   badge: "bg-cyan-400/20 text-cyan-400 border-cyan-400/40",   dot: "bg-cyan-400"   },
  { border: "border-pink-400",   bg: "bg-pink-400/10",   text: "text-pink-400",   badge: "bg-pink-400/20 text-pink-400 border-pink-400/40",   dot: "bg-pink-400"   },
];

function getSupersetColorIndex(group: string, allGroups: string[]): number {
  const idx = allGroups.indexOf(group);
  return idx >= 0 ? idx % SUPERSET_COLORS.length : 0;
}

// ─── Sous-composant : carte session ──────────────────────────────────────────

function SessionCard({
  session, exercises, isValidated, athleteVma, athleteFcMax = null, athleteFcRepos = null,
  libraryExercises, copiedWeekFeedback,
  onDelete, onAddExercise, onDeleteExercise, onExerciseChange, onSerieDetailChange, onToggleSuperSet, onNoteChange, onCopySession, onDurationChange, onUnlock, isOpen, onOpenChange, autoOpenExerciseId, onAutoOpenConsumed,
}: {
  session: Session;
  exercises: Exercise[];
  isValidated: boolean;
  athleteVma?: number | null;
  athleteFcMax?: number | null;
  athleteFcRepos?: number | null;
  libraryExercises: LibraryExercise[];
  copiedWeekFeedback?: Record<string, ExerciseFeedback>;
  onDelete: (e: React.MouseEvent) => void;
  onAddExercise: () => void;
  onDeleteExercise: (exerciseId: number) => void;
  onExerciseChange: (exerciseId: number, field: string, value: string) => void;
  onSerieDetailChange: (exerciseId: number, serieIndex: number, field: string, value: string) => void;
  onToggleSuperSet?: (exerciseId: number) => void;
  onNoteChange?: (note: string) => void;
  onCopySession?: () => void;
  onDurationChange?: (minutes: number | null) => void;
  onUnlock?: () => void;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  autoOpenExerciseId?: number | null;
  onAutoOpenConsumed?: () => void;
}) {
  const open = !!isOpen;
  const setOpen = (o: boolean) => onOpenChange?.(o);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const cfg = SESSION_TYPE_CONFIG[session.session_type];

  // Données cardio du premier exercice
  const cardioExercise = exercises[0];
  const cardioData: CardioData = (() => {
    if (!cardioExercise?.cardio_content) return { steps: [], blocks: [] };
    try { return JSON.parse(cardioExercise.cardio_content); } catch { return { steps: [], blocks: [] }; }
  })();
  const cardioSport = (cardioExercise?.cardio_sport as "course" | "velo" | "natation" | undefined) || "course";

  // Distance & durée pour séances cardio
  const cardioStats = (() => {
    if (session.session_type !== "cardio") return null;
    let totalKm = 0;
    let totalSec = 0;
    for (const ex of exercises) {
      if (!(ex as any).cardio_content) continue;
      try {
        const parsed = JSON.parse((ex as any).cardio_content);
        const data = Array.isArray(parsed) ? { steps: parsed, blocks: [] } : parsed;
        const m = calculateCardioMetrics(data, athleteVma);
        totalKm += m.totalDistanceKm;
        totalSec += m.totalDurationMinutes * 60;
      } catch { /* ignore */ }
    }
    if (totalKm <= 0 && totalSec <= 0) return null;
    return {
      dist: totalKm >= 1 ? `${totalKm.toFixed(1)} km` : totalKm > 0 ? `${Math.round(totalKm * 1000)} m` : null,
      dur: totalSec > 0 ? formatCardioSessionDuration(Math.round(totalSec)) : null,
    };
  })();

  // Durée : valeur forcée par le coach, sinon estimation (cardio via allure, renfo via calculateur)
  const isManualDur = session.manual_duration_minutes != null;
  const autoDurLabel =
    session.session_type === "cardio"
      ? cardioStats?.dur ?? null
      : exercises.length > 0
        ? formatSessionDuration(calculateSessionDuration(exercises as any))
        : null;
  const durLabel = isManualDur ? `${session.manual_duration_minutes} min` : autoDurLabel;
  const [durOpen, setDurOpen] = useState(false);
  const [durVal, setDurVal] = useState(session.manual_duration_minutes != null ? String(session.manual_duration_minutes) : "");
  useEffect(() => { setDurVal(session.manual_duration_minutes != null ? String(session.manual_duration_minutes) : ""); }, [session.manual_duration_minutes, durOpen]);
  const saveDur = () => { const n = parseInt(durVal, 10); onDurationChange?.(!isNaN(n) && n > 0 ? n : null); setDurOpen(false); };

  // Completion status from athlete data (direct exercise fields)
  const completionStatus: "none" | "partial" | "full" = (() => {
    if (exercises.length === 0) return "none";
    const doneCount = exercises.filter((ex: any) =>
      ex.skipped === true ||
      ex.sportif_rpe != null ||
      ex.actual_distance_km != null ||
      ex.actual_duration_minutes != null ||
      ex.actual_pace_min_per_km != null ||
      ex.actual_avg_heart_rate != null
    ).length;
    if (doneCount === 0) return "none";
    if (doneCount === exercises.length) return "full";
    return "partial";
  })();

  const statusDot =
    completionStatus === "full"
      ? "bg-emerald-500"
      : completionStatus === "partial"
      ? "bg-amber-400"
      : "bg-muted-foreground/30";

  return (
    <>
      {/* Carte tap pour ouvrir */}
      <div
        className={cn(
          "relative rounded-2xl border border-border/60 bg-card p-4 pl-5 active:bg-card/80 transition-colors cursor-pointer overflow-hidden",
          "before:absolute before:inset-y-0 before:left-0 before:w-1 before:content-['']",
          cfg.accent,
        )}
        onClick={() => setOpen(true)}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              {/* Completion dot */}
              <div
                className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${statusDot}`}
                title={
                  completionStatus === "full"
                    ? "Séance terminée"
                    : completionStatus === "partial"
                    ? "Séance partiellement faite"
                    : "Non effectuée"
                }
              />
              <span className="text-base font-bold">{session.name}</span>
              <Badge variant="outline" className={cn("text-xs", cfg.color)}>
                {cfg.emoji} {cfg.label}
              </Badge>
            </div>
            {exercises.length > 0 ? (
              <p className="text-sm text-muted-foreground flex items-center gap-1 flex-wrap">
                <span>{exercises.length} exercice{exercises.length > 1 ? "s" : ""}</span>
                {cardioStats?.dist && <span>· {cardioStats.dist}</span>}
                {durLabel && (
                  <>
                    <span>·</span>
                    {isValidated || !onDurationChange ? (
                      <span className={isManualDur ? "font-medium text-primary" : ""}>{durLabel}</span>
                    ) : (
                      <Popover open={durOpen} onOpenChange={setDurOpen}>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setDurOpen(true); }}
                            className={`underline decoration-dotted underline-offset-2 active:text-primary ${isManualDur ? "font-medium text-primary" : ""}`}
                          >
                            {durLabel}{isManualDur ? " ✎" : ""}
                          </button>
                        </PopoverTrigger>
                        <PopoverContent className="w-56 p-2" align="start" onClick={(e) => e.stopPropagation()}>
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">Durée de la séance (min)</p>
                          <div className="flex items-center gap-1.5">
                            <Input type="number" inputMode="numeric" autoFocus value={durVal}
                              onChange={(e) => setDurVal(e.target.value)}
                              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveDur(); } }}
                              placeholder="ex: 60" className="h-8 text-sm" />
                            <Button size="sm" className="h-8 px-2 text-xs" onClick={saveDur}>OK</Button>
                          </div>
                          {isManualDur && (
                            <button type="button" onClick={() => { onDurationChange?.(null); setDurOpen(false); }}
                              className="mt-1.5 text-[11px] text-muted-foreground underline underline-offset-2 active:text-primary">
                              ↺ Revenir à l'estimation auto
                            </button>
                          )}
                        </PopoverContent>
                      </Popover>
                    )}
                  </>
                )}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">Vide — tap pour ajouter</p>
            )}
          </div>
          {/* Note privée coach */}
          <Popover>
            <PopoverTrigger asChild>
              <button onClick={(e) => e.stopPropagation()} title={session.coach_note ? "Note du coach" : "Ajouter une note (privée)"}
                className="relative p-2 text-muted-foreground/50 active:text-primary shrink-0">
                <StickyNote className="h-4 w-4" />
                {session.coach_note && <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-primary ring-2 ring-background" />}
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-2" align="end" onClick={(e) => e.stopPropagation()}>
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">Note privée (coach)</p>
              <Input
                defaultValue={session.coach_note || ""}
                placeholder="Note perso, copiée avec la semaine…"
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => onNoteChange?.(e.target.value)}
              />
            </PopoverContent>
          </Popover>
          {onCopySession && (
            <button
              onClick={(e) => { e.stopPropagation(); onCopySession(); }}
              title="Copier cette séance (pour un autre athlète)"
              className="p-2 text-muted-foreground/50 active:text-primary transition-colors shrink-0"
            >
              <Copy className="h-4 w-4" />
            </button>
          )}
          {!isValidated && (
            <button
              onClick={(e) => { e.stopPropagation(); onDelete(e); }}
              className="p-2 text-muted-foreground active:text-destructive transition-colors shrink-0"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Lien Garmin déposé par l'athlète */}
        {session.garmin_link && (
          <a
            href={/^https?:\/\//i.test(session.garmin_link) ? session.garmin_link : `https://${session.garmin_link}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="mt-2 flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-xs text-primary active:bg-primary/10"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Séance Strava (Garmin) — ouvrir</span>
          </a>
        )}

        {/* Aperçu : TOUS les exercices (nom · séries×reps · charge) */}
        {session.session_type === "renfo" && exercises.length > 0 && (() => {
          const allGroups = [...new Set(exercises.filter(e => e.super_set_group).map(e => e.super_set_group as string))];
          const hasSupersets = allGroups.length > 0;
          return (
            <div className="mt-3 space-y-0.5">
              {hasSupersets && (
                <div className="flex items-center gap-1 mb-1">
                  <Link2 className="h-3 w-3 text-orange-400" />
                  <span className="text-[10px] text-orange-400 font-medium">
                    {allGroups.length} superset{allGroups.length > 1 ? "s" : ""}
                  </span>
                </div>
              )}
              {exercises.map((ex) => {
                const colorIdx = ex.super_set_group ? getSupersetColorIndex(ex.super_set_group, allGroups) : -1;
                const color = colorIdx >= 0 ? SUPERSET_COLORS[colorIdx] : null;
                const m = unitModeOf(ex);
                const val = ex.reps ? (m === "reps" ? ex.reps : formatMeasure(ex.reps, m)) : "";
                const sr = ex.series && val ? `${ex.series}×${val}` : ex.series || val || "";
                const charge = (ex.charge || "").trim();
                return (
                  <div key={ex.id} className={cn("text-[11px] text-muted-foreground flex items-center gap-1.5 rounded px-1 py-0.5", color?.bg)}>
                    {color
                      ? <Link2 className={cn("h-2.5 w-2.5 shrink-0", color.text)} />
                      : <div className="h-1 w-1 rounded-full bg-muted-foreground/40 shrink-0" />}
                    <span className="truncate flex-1 text-foreground/80">{ex.exercice || "—"}</span>
                    {sr && <span className="shrink-0 tabular-nums">{sr}</span>}
                    {charge && <span className="shrink-0 text-primary/80 font-medium">{charge}</span>}
                  </div>
                );
              })}
            </div>
          );
        })()}

        {/* Preview cardio */}
        {session.session_type === "cardio" && (() => {
          const rpe = (cardioExercise as any)?.sportif_rpe != null ? Number((cardioExercise as any).sportif_rpe) : null;
          const rpeColor = rpe === null ? "text-green-400"
            : rpe <= 4 ? "text-green-400"
            : rpe <= 6 ? "text-yellow-400"
            : rpe <= 8 ? "text-orange-400"
            : "text-red-400";
          const rpeDot = rpe === null ? "bg-green-400"
            : rpe <= 4 ? "bg-green-400"
            : rpe <= 6 ? "bg-yellow-400"
            : rpe <= 8 ? "bg-orange-400"
            : "bg-red-400";

          return (
            <div className="mt-2 space-y-1">
              <p className="text-xs text-muted-foreground">
                {cardioData.steps.length > 0
                  ? `${cardioData.steps.length} étape${cardioData.steps.length > 1 ? "s" : ""}`
                  : "Tap pour configurer"}
              </p>
              {/* Rappel du contenu de la séance (étapes) */}
              {cardioData.steps.length > 0 && (() => {
                const mvLabel: Record<string, string> = { course: "Course", marche: "Marche", velo: "Vélo", natation: "Natation", repos: "Repos" };
                const fmt = (s: any) => {
                  const mv = mvLabel[s.movement_type] || s.movement_type || "";
                  const measure = s.effort_type === "distance"
                    ? (s.distance != null ? `${s.distance}${s.distance_unit === "km" ? " km" : " m"}` : "")
                    : (s.duration != null ? formatDurationSec(String(s.duration)) : "");
                  const intensity = s.vma_percentage ? `${s.vma_percentage}% VMA`
                    : s.ftp_percentage ? `${s.ftp_percentage}% FTP`
                    : s.rpe ? `RPE ${s.rpe}`
                    : s.target_heart_rate ? `${s.target_heart_rate} bpm` : "";
                  return [mv, measure, intensity].filter(Boolean).join(" · ");
                };
                const shown = cardioData.steps.slice(0, 5);
                return (
                  <div className="space-y-0.5">
                    {shown.map((s: any, i: number) => (
                      <div key={s.id ?? i} className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                        <span className="h-1 w-1 rounded-full bg-muted-foreground/40 shrink-0" />
                        <span className="truncate">{fmt(s) || "—"}</span>
                      </div>
                    ))}
                    {cardioData.steps.length > 5 && (
                      <p className="text-[11px] text-muted-foreground/50 pl-2.5">+{cardioData.steps.length - 5} autre{cardioData.steps.length - 5 > 1 ? "s" : ""}…</p>
                    )}
                  </div>
                );
              })()}
              {/* Commentaire coach */}
              {cardioExercise?.commentaire && (
                <p className={`text-xs italic truncate ${rpe !== null ? rpeColor + "/80" : "text-muted-foreground/70"}`}>
                  📝 {cardioExercise.commentaire}
                </p>
              )}
              {/* Retour sportif en preview */}
              {cardioExercise && (cardioExercise.actual_distance_km != null || cardioExercise.actual_duration_minutes != null) && (
                <div className={`flex items-center gap-2 text-xs font-medium ${rpeColor}`}>
                  <div className={`h-1.5 w-1.5 rounded-full shrink-0 ${rpeDot}`} />
                  {cardioExercise.actual_distance_km != null && (
                    <span>{Number(cardioExercise.actual_distance_km).toFixed(1)} km réalisé</span>
                  )}
                  {cardioExercise.actual_duration_minutes != null && (
                    <span>· {Math.floor(Number(cardioExercise.actual_duration_minutes) / 60)}h{Math.round(Number(cardioExercise.actual_duration_minutes) % 60).toString().padStart(2, "0")}</span>
                  )}
                  {rpe !== null && <span className="opacity-70">· RPE {rpe}</span>}
                  {(cardioExercise as any).linked_strava_activity_id && <span className="text-orange-400">· Strava</span>}
                </div>
              )}
              {/* Commentaire sportif en preview */}
              {cardioExercise && (cardioExercise as any).sportif_comment && (
                <p className={`text-xs italic truncate ${rpeColor}/80`}>
                  💬 "{(cardioExercise as any).sportif_comment}"
                </p>
              )}
            </div>
          );
        })()}
      </div>

      {/* ── Sheet détail session ─────────────────────────────────────── */}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="h-[92dvh] flex flex-col p-0 rounded-t-2xl">
          <SheetHeader className="px-5 pt-5 pb-3 border-b border-border/40 shrink-0">
            <div className="flex items-center gap-2 pr-9">
              <SheetTitle className="text-base truncate">{session.name}</SheetTitle>
              <Badge variant="outline" className={cn("text-xs shrink-0", cfg.color)}>{cfg.emoji} {cfg.label}</Badge>
              {session.session_type !== "renfo" && (
                <Button onClick={() => setOpen(false)} size="sm" className="ml-auto mr-7 h-8 px-4 rounded-lg shrink-0">
                  Valider
                </Button>
              )}
            </div>
            {isValidated && onUnlock && (
              <div className="mt-2 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <p className="text-[11px] text-amber-400 flex-1 text-left">Séance verrouillée</p>
                <button
                  onClick={onUnlock}
                  className="text-xs font-semibold text-amber-400 border border-amber-400/50 rounded-lg px-2.5 py-1 active:bg-amber-400/20 transition-colors shrink-0"
                >
                  Modifier
                </button>
              </div>
            )}
          </SheetHeader>

          {(session.athlete_session_comment || session.athlete_session_rpe != null) && (
            <div className="mx-5 mt-3 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 shrink-0">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-primary mb-0.5">
                <MessageSquare className="h-3 w-3" />
                Retour de l'athlète en fin de séance
                {session.athlete_session_rpe != null && (
                  <span className="ml-auto rounded bg-primary/15 px-1.5 py-0.5 text-primary">RPE {session.athlete_session_rpe}/10</span>
                )}
              </div>
              {session.athlete_session_comment && (
                <p className="text-xs text-foreground/80 italic whitespace-pre-wrap break-words">"{session.athlete_session_comment}"</p>
              )}
            </div>
          )}

          <div className="flex-1 overflow-y-auto">

            {/* ─── Renfo : liste d'exercices inline ─── */}
            {session.session_type === "renfo" && (
              <>
                {exercises.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-48 gap-3 text-muted-foreground px-6">
                    <div className="h-14 w-14 rounded-2xl bg-secondary/70 flex items-center justify-center">
                      <Dumbbell className="h-7 w-7 opacity-40" />
                    </div>
                    <p className="text-sm text-center">Aucun exercice pour l'instant.<br /><span className="opacity-70">Ajoute le premier ci-dessous.</span></p>
                  </div>
                ) : (() => {
                  const allGroups = [...new Set(exercises.filter(e => e.super_set_group).map(e => e.super_set_group as string))];
                  // Regroupe les exercices en blocs : soit un exercice seul, soit un super-set (≥2)
                  type Block = { kind: "single"; ex: Exercise } | { kind: "super"; gid: string; members: Exercise[] };
                  const blocks: Block[] = [];
                  for (let k = 0; k < exercises.length;) {
                    const ex = exercises[k];
                    const gid = ex.super_set_group || null;
                    const size = gid ? exercises.filter(e => e.super_set_group === gid).length : 0;
                    if (gid && size >= 2) {
                      const members: Exercise[] = [];
                      let j = k;
                      while (j < exercises.length && exercises[j].super_set_group === gid) { members.push(exercises[j]); j++; }
                      blocks.push({ kind: "super", gid, members });
                      k = j;
                    } else {
                      blocks.push({ kind: "single", ex });
                      k++;
                    }
                  }

                  const renderRow = (ex: Exercise) => (
                    <RenfoExerciseRow
                      exercise={ex}
                      sessionId={session.id}
                      isValidated={isValidated}
                      libraryExercises={libraryExercises}
                      feedback={(() => {
                        // Feedback lu sur la LIGNE précise (dissocie 2 exos de même nom).
                        const e: any = ex;
                        const has = e.sportif_rpe != null || e.sportif_comment != null || e.skipped === true || (e.serie_rpe_details && e.serie_rpe_details.length > 0);
                        return has
                          ? { sportif_rpe: e.sportif_rpe ?? null, sportif_comment: e.sportif_comment ?? null, skipped: e.skipped ?? false, serie_rpe_details: e.serie_rpe_details ?? null }
                          : null;
                      })()}
                      onChange={(field, value) => onExerciseChange(ex.id, field, value)}
                      onSerieDetailChange={(si, field, value) => onSerieDetailChange(ex.id, si, field, value)}
                      onDelete={() => onDeleteExercise(ex.id)}
                      autoOpen={autoOpenExerciseId === ex.id}
                      onAutoOpened={onAutoOpenConsumed}
                    />
                  );

                  return (
                    <div className="px-3 py-3 space-y-2">
                      {blocks.map((block, bIdx) => {
                        // Id du dernier exercice du bloc → sert au bouton "Lier" vers le bloc suivant
                        const lastExId = block.kind === "single" ? block.ex.id : block.members[block.members.length - 1].id;
                        return (
                          <div key={block.kind === "single" ? block.ex.id : block.gid}>
                            {block.kind === "single" ? (
                              /* ── Exercice simple : carte encadrée ── */
                              <div className="rounded-xl border border-border/60 bg-card/40 overflow-hidden">
                                {renderRow(block.ex)}
                              </div>
                            ) : (() => {
                              /* ── Super-set : cadre distinct englobant ── */
                              const colorIdx = getSupersetColorIndex(block.gid, allGroups);
                              const color = SUPERSET_COLORS[colorIdx];
                              return (
                                <div className={cn("rounded-xl border-2 overflow-hidden", color.border, color.bg)}>
                                  <div className={cn("flex items-center gap-2 px-4 py-1.5", color.bg)}>
                                    <Link2 className={cn("h-3.5 w-3.5 shrink-0", color.text)} />
                                    <span className={cn("text-[10px] font-bold uppercase tracking-wider", color.text)}>
                                      Superset · {block.members.length} exercices
                                    </span>
                                  </div>
                                  {block.members.map((mex, mIdx) => (
                                    <div key={mex.id}>
                                      <div className="bg-background/60">{renderRow(mex)}</div>
                                      {/* Bouton Délier entre deux membres */}
                                      {!isValidated && onToggleSuperSet && mIdx < block.members.length - 1 && (
                                        <div className={cn("flex justify-center py-1", color.bg)}>
                                          <button
                                            onClick={() => onToggleSuperSet(mex.id)}
                                            className={cn("flex items-center gap-1 text-[10px] font-semibold rounded-full px-2.5 py-1 border active:opacity-70", color.badge)}
                                          >
                                            <Unlink className="h-3 w-3" /> Délier
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              );
                            })()}

                            {/* Bouton "Lier en super-set" entre ce bloc et le suivant */}
                            {!isValidated && onToggleSuperSet && bIdx < blocks.length - 1 && (
                              <div className="flex items-center gap-2 py-1.5">
                                <div className="h-px flex-1 border-t border-border/30 border-dashed" />
                                <button
                                  onClick={() => onToggleSuperSet(lastExId)}
                                  className="flex items-center gap-1 text-[10px] font-semibold rounded-full px-2.5 py-1 border border-border/50 text-muted-foreground bg-secondary active:bg-muted transition-colors shrink-0"
                                >
                                  <Link2 className="h-3 w-3" /> Lier en super-set
                                </button>
                                <div className="h-px flex-1 border-t border-border/30 border-dashed" />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </>
            )}

            {/* ─── Cardio : CardioStepBuilder complet ─── */}
            {session.session_type === "cardio" && (
              <div className="px-4 py-4 space-y-4">

                {/* ── Retours du sportif — collapsible en haut ── */}
                {cardioExercise && (
                  cardioExercise.actual_distance_km != null ||
                  cardioExercise.actual_duration_minutes != null ||
                  (cardioExercise as any).actual_avg_heart_rate != null ||
                  (cardioExercise as any).sportif_rpe != null ||
                  (cardioExercise as any).sportif_comment
                ) && (() => {
                  const feedbackDate = (cardioExercise as any).sportif_feedback_at
                    ? new Date((cardioExercise as any).sportif_feedback_at).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })
                    : null;
                  return (
                    <div className="rounded-xl border border-green-500/30 bg-green-500/8 overflow-hidden">
                      {/* Header cliquable */}
                      <button
                        type="button"
                        className="w-full flex items-center gap-2 px-4 py-3 active:bg-green-500/10 transition-colors"
                        onClick={() => setFeedbackOpen((v) => !v)}
                      >
                        <div className="h-2 w-2 rounded-full bg-green-500 shrink-0" />
                        <div className="flex-1 text-left">
                          <span className="text-xs font-semibold text-green-600 uppercase tracking-wide">
                            Retour du sportif
                          </span>
                          {feedbackDate && (
                            <span className="ml-2 text-[10px] font-normal text-green-600/70">· {feedbackDate}</span>
                          )}
                          {(cardioExercise as any).linked_strava_activity_id && (
                            <span className="ml-2 text-[10px] font-normal text-orange-500">via Strava</span>
                          )}
                        </div>
                        {feedbackOpen
                          ? <ChevronUp className="h-4 w-4 text-green-600/70 shrink-0" />
                          : <ChevronDown className="h-4 w-4 text-green-600/70 shrink-0" />
                        }
                      </button>

                      {/* Contenu dépliable */}
                      {feedbackOpen && (
                        <div className="px-4 pb-4 space-y-3 border-t border-green-500/20">
                          <div className="grid grid-cols-2 gap-2 pt-3">
                            {cardioExercise.actual_distance_km != null && (
                              <div className="bg-background/60 rounded-lg px-3 py-2">
                                <p className="text-[10px] text-muted-foreground uppercase">Distance</p>
                                <p className="text-base font-bold">{Number(cardioExercise.actual_distance_km).toFixed(1)} <span className="text-xs font-normal text-muted-foreground">km</span></p>
                              </div>
                            )}
                            {cardioExercise.actual_duration_minutes != null && (
                              <div className="bg-background/60 rounded-lg px-3 py-2">
                                <p className="text-[10px] text-muted-foreground uppercase">Durée</p>
                                <p className="text-base font-bold">
                                  {Math.floor(Number(cardioExercise.actual_duration_minutes) / 60)}h{Math.round(Number(cardioExercise.actual_duration_minutes) % 60).toString().padStart(2, "0")}
                                </p>
                              </div>
                            )}
                            {(cardioExercise as any).actual_avg_heart_rate != null && (
                              <div className="bg-background/60 rounded-lg px-3 py-2">
                                <p className="text-[10px] text-muted-foreground uppercase">FC moy.</p>
                                <p className="text-base font-bold">{(cardioExercise as any).actual_avg_heart_rate} <span className="text-xs font-normal text-muted-foreground">bpm</span></p>
                              </div>
                            )}
                            {(cardioExercise as any).actual_max_heart_rate != null && (
                              <div className="bg-background/60 rounded-lg px-3 py-2">
                                <p className="text-[10px] text-muted-foreground uppercase">FC max</p>
                                <p className="text-base font-bold">{(cardioExercise as any).actual_max_heart_rate} <span className="text-xs font-normal text-muted-foreground">bpm</span></p>
                              </div>
                            )}
                            {(cardioExercise as any).actual_cadence != null && (
                              <div className="bg-background/60 rounded-lg px-3 py-2">
                                <p className="text-[10px] text-muted-foreground uppercase">Cadence</p>
                                <p className="text-base font-bold">{Math.round((cardioExercise as any).actual_cadence)} <span className="text-xs font-normal text-muted-foreground">spm</span></p>
                              </div>
                            )}
                            {(cardioExercise as any).actual_elevation_gain != null && (cardioExercise as any).actual_elevation_gain > 0 && (
                              <div className="bg-background/60 rounded-lg px-3 py-2">
                                <p className="text-[10px] text-muted-foreground uppercase">Dénivelé</p>
                                <p className="text-base font-bold">+{Math.round((cardioExercise as any).actual_elevation_gain)} <span className="text-xs font-normal text-muted-foreground">m</span></p>
                              </div>
                            )}
                            {(cardioExercise as any).actual_calories != null && (
                              <div className="bg-background/60 rounded-lg px-3 py-2">
                                <p className="text-[10px] text-muted-foreground uppercase">Calories</p>
                                <p className="text-base font-bold">{(cardioExercise as any).actual_calories} <span className="text-xs font-normal text-muted-foreground">kcal</span></p>
                              </div>
                            )}
                            {(cardioExercise as any).sportif_rpe != null && (
                              <div className="bg-background/60 rounded-lg px-3 py-2">
                                <p className="text-[10px] text-muted-foreground uppercase">RPE ressenti</p>
                                <p className="text-base font-bold">{(cardioExercise as any).sportif_rpe} <span className="text-xs font-normal text-muted-foreground">/10</span></p>
                              </div>
                            )}
                          </div>
                          {(cardioExercise as any).actual_heart_rate_zones?.length > 0 && (
                            <div className="mt-2 pt-2 border-t border-green-500/20">
                              <HeartRateZonesBar zones={(cardioExercise as any).actual_heart_rate_zones} compact fcMax={athleteFcMax} fcRepos={athleteFcRepos} />
                            </div>
                          )}
                          {(cardioExercise as any).sportif_comment && (
                            <p className="text-xs text-muted-foreground italic border-t border-green-500/20 pt-2 whitespace-pre-line break-words">
                              {(cardioExercise as any).sportif_comment}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                <CardioStepBuilder
                  steps={cardioData.steps}
                  blocks={cardioData.blocks}
                  onChange={(newData: CardioData) => {
                    if (cardioExercise) {
                      onExerciseChange(cardioExercise.id, "cardio_content", JSON.stringify(newData));
                    }
                  }}
                  athleteVma={athleteVma}
                  athleteFcMax={athleteFcMax}
                  athleteFcRepos={athleteFcRepos}
                  disabled={isValidated}
                  sportType={cardioSport !== "yoga" && cardioSport !== "hiit" ? cardioSport : "course"}
                />
                <div className="flex items-center gap-2">
                  <Checkbox
                    checked={!!(cardioExercise as any)?.request_activity_link}
                    onCheckedChange={(c) => cardioExercise && onExerciseChange(cardioExercise.id, "request_activity_link", c === true)}
                    disabled={isValidated}
                  />
                  <label className="text-xs">Demander le lien Garmin/Strava de la sortie</label>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Commentaire</label>
                  <Input
                    value={cardioExercise?.commentaire || ""}
                    onChange={(e) => cardioExercise && onExerciseChange(cardioExercise.id, "commentaire", e.target.value)}
                    placeholder="Consignes pour l'athlète…"
                    className="h-11"
                    disabled={isValidated}
                  />
                </div>
              </div>
            )}

            {/* ─── Récup ─── */}
            {session.session_type === "recup" && (
              <div className="px-4 py-4 space-y-3">
                {exercises.map((ex, idx) => {
                  const prev = idx > 0 ? exercises[idx - 1] : null;
                  const nxt = idx < exercises.length - 1 ? exercises[idx + 1] : null;
                  const grouped = !!ex.super_set_group;
                  const groupStart = grouped && (!prev || prev.super_set_group !== ex.super_set_group);
                  const members = grouped ? exercises.filter((e) => e.super_set_group === ex.super_set_group) : [];
                  const rounds = grouped ? Math.max(1, ...members.map((m) => parseInt(m.series, 10) || 1)) : 1;
                  const setRounds = (v: number) => members.forEach((m) => onExerciseChange(m.id, "series", String(Math.max(1, v))));
                  const linked = grouped && nxt && ex.super_set_group === nxt.super_set_group;
                  const bothDiff = grouped && nxt && !!nxt.super_set_group && ex.super_set_group !== nxt.super_set_group;
                  return (
                    <div key={ex.id}>
                      {groupStart && (
                        <div className="flex items-center gap-2 flex-wrap rounded-t-xl border border-primary/40 bg-primary/10 px-3 py-2 mb-0">
                          <Badge variant="default" className="text-[10px]">Circuit · {members.length} exos</Badge>
                          <span className="text-[11px] text-muted-foreground">enchaînés</span>
                          <div className="flex items-center gap-1 ml-auto">
                            <span className="text-[11px] font-medium">Tours</span>
                            <button type="button" disabled={isValidated} className="h-7 w-7 rounded-md border border-border bg-background flex items-center justify-center text-sm font-bold disabled:opacity-40" onClick={() => setRounds(rounds - 1)}>−</button>
                            <span className="w-6 text-center font-bold tabular-nums text-sm">{rounds}</span>
                            <button type="button" disabled={isValidated} className="h-7 w-7 rounded-md border border-border bg-background flex items-center justify-center text-sm font-bold disabled:opacity-40" onClick={() => setRounds(rounds + 1)}>+</button>
                          </div>
                        </div>
                      )}
                      <div className={cn("space-y-3 p-3 rounded-xl border", grouped ? "border-primary/40 border-l-4 border-l-primary bg-primary/5" : "border-border/50")}>
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">Exercice</label>
                          <div className="flex items-center gap-1">
                            <ExerciseCombobox
                              value={ex.exercice}
                              onChange={(v) => onExerciseChange(ex.id, "exercice", v)}
                              exercises={libraryExercises.filter((l) => { const c = (l.category || "").toLowerCase(); return c.includes("mobilit") || c.includes("souplesse"); })}
                              disabled={isValidated}
                            />
                            {!isValidated && (
                              <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-destructive" onClick={() => onDeleteExercise(ex.id)}>
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <Input value={ex.reps} onChange={(e) => onExerciseChange(ex.id, "reps", e.target.value)}
                            onBlur={(e) => { if ((ex as any).is_duration) { const p = parseDurationInput(e.target.value); if (p !== e.target.value) onExerciseChange(ex.id, "reps", p); } }}
                            placeholder={(ex as any).is_duration ? "sec ou 10min" : "ex: 12 reps"} className="h-10 w-28" disabled={isValidated} />
                          <label className="flex items-center gap-1 text-xs"><Checkbox checked={!!(ex as any).is_duration} onCheckedChange={(c) => onExerciseChange(ex.id, "is_duration", c === true ? "true" : "false")} disabled={isValidated} />sec</label>
                          <label className="flex items-center gap-1 text-xs"><Checkbox checked={!!(ex as any).per_side} onCheckedChange={(c) => onExerciseChange(ex.id, "per_side", (c === true) as any)} disabled={isValidated} />par côté</label>
                          {!grouped && (
                            <div className="flex items-center gap-1 ml-auto">
                              <span className="text-xs text-muted-foreground">séries</span>
                              <button type="button" disabled={isValidated} className="h-7 w-7 rounded-md border border-border bg-secondary flex items-center justify-center text-sm font-bold disabled:opacity-40" onClick={() => { const c = parseInt(ex.series, 10) || 1; onExerciseChange(ex.id, "series", String(Math.max(1, c - 1))); }}>−</button>
                              <span className="w-6 text-center font-bold tabular-nums text-sm">{ex.series || "1"}</span>
                              <button type="button" disabled={isValidated} className="h-7 w-7 rounded-md border border-border bg-secondary flex items-center justify-center text-sm font-bold disabled:opacity-40" onClick={() => { const c = parseInt(ex.series, 10) || 1; onExerciseChange(ex.id, "series", String(c + 1)); }}>+</button>
                            </div>
                          )}
                        </div>
                        <Input value={ex.commentaire} onChange={(e) => onExerciseChange(ex.id, "commentaire", e.target.value)} placeholder="Notes…" className="h-10" disabled={isValidated} />
                      </div>
                      {!isValidated && nxt && !bothDiff && onToggleSuperSet && (
                        <div className="flex items-center justify-center py-1">
                          <button type="button" onClick={() => onToggleSuperSet(ex.id)}
                            className={cn("flex items-center gap-1 rounded-full border px-3 h-7 text-[11px] font-medium", linked ? "border-primary/40 text-primary bg-primary/10" : "border-border text-muted-foreground")}>
                            {linked ? <><Unlink className="h-3 w-3" /> Séparer</> : <><Link2 className="h-3 w-3" /> Lier en circuit</>}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Footer : ajouter exercice (renfo + mobilité) */}
          {!isValidated && (session.session_type === "renfo" || session.session_type === "recup") && (
            <div className="px-5 py-4 border-t border-border/40 shrink-0 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              <button
                onClick={onAddExercise}
                className="w-full h-12 rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 text-primary font-semibold text-base flex items-center justify-center gap-2 active:bg-primary/10 active:scale-[0.99] transition-all"
              >
                <Plus className="h-5 w-5" />
                Ajouter un exercice
              </button>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

// ─── Composant principal ──────────────────────────────────────────────────────

export function MobileProgView({
  sessions, sessionExercises, selectedWeekToProgram, availableWeeks,
  isValidated, libraryExercises, onWeekChange, onCreateSession, onDeleteSession,
  onAddExercise, onDeleteExercise, onExerciseChange, onSerieDetailChange, onToggleSuperSet, onSessionNoteChange,
  onSave, onUnvalidate, isSaving, allowAddExercises, onToggleAllowAddExercises,
  hasPreviousWeeks, onCopyPreviousWeek, onOpenCopyDialog,
  onCopySession, onPasteSession, onSessionDurationChange, clipboardSessionName,
  athleteVma,
  athleteFcMax = null, athleteFcRepos = null,
  copiedWeekFeedback, onShowFeedback, hasFeedback,
  autoOpenExercise, onAutoOpenConsumed,
}: MobileProgViewProps) {
  const [showCreateSheet, setShowCreateSheet] = useState(false);

  // Séance actuellement ouverte dans l'éditeur (contrôlée par le parent) :
  // accès rapide (puce) ou ouverture auto d'une séance qui vient d'être créée.
  const [openId, setOpenId] = useState<number | null>(null);
  const prevIdsRef = useRef<Set<number>>(new Set());
  const pendingCreateRef = useRef(false);
  useEffect(() => {
    const ids = sessions.map((s) => s.id);
    if (pendingCreateRef.current) {
      const added = ids.find((id) => !prevIdsRef.current.has(id));
      if (added != null) { setOpenId(added); pendingCreateRef.current = false; }
    }
    prevIdsRef.current = new Set(ids);
  }, [sessions]);
  useEffect(() => { setOpenId(null); }, [selectedWeekToProgram.week, selectedWeekToProgram.year]);
  const createSession = (type: "renfo" | "cardio" | "recup", sport?: "course" | "velo" | "natation") => {
    pendingCreateRef.current = true;
    onCreateSession(type, sport);
  };

  const currentIndex = availableWeeks.findIndex(
    (w) => w.week === selectedWeekToProgram.week && w.year === selectedWeekToProgram.year,
  );
  const currentWeek = availableWeeks[currentIndex];
  const prevWeek = availableWeeks[currentIndex - 1];
  const nextWeek = availableWeeks[currentIndex + 1];

  // Récapitulatif de la semaine : répartition par type + durée totale estimée
  const recap = (() => {
    if (sessions.length === 0) return null;
    const counts: Record<Session["session_type"], number> = { renfo: 0, cardio: 0, recup: 0 };
    let totalSec = 0;
    for (const s of sessions) {
      counts[s.session_type] = (counts[s.session_type] ?? 0) + 1;
      const sec = sessionDurationSeconds(s, sessionExercises[s.id] || [], athleteVma);
      if (sec) totalSec += sec;
    }
    return { counts, totalSec };
  })();

  return (
    <div className="flex flex-col min-h-0">

      {/* ── En-tête semaine + récapitulatif ─────────────────────────────── */}
      <div className="mb-3 rounded-2xl border border-border/60 bg-card/60 overflow-hidden">
        <div className="flex items-center gap-2 p-2">
          <button
            onClick={() => prevWeek && onWeekChange(prevWeek.week, prevWeek.year)}
            disabled={!prevWeek}
            className="h-11 w-11 rounded-xl border border-border/70 bg-secondary/60 flex items-center justify-center disabled:opacity-25 active:bg-muted transition-colors shrink-0"
            aria-label="Semaine précédente"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="flex-1 text-center">
            <p className="text-lg font-extrabold leading-none tracking-tight">
              <span className="text-primary">S{selectedWeekToProgram.week}</span>
              <span className="text-muted-foreground font-semibold text-sm"> · {selectedWeekToProgram.year}</span>
            </p>
            {currentWeek && (
              <p className="text-[11px] text-muted-foreground mt-1">
                {formatWeekRange(currentWeek.monday)}
              </p>
            )}
          </div>
          <button
            onClick={() => nextWeek && onWeekChange(nextWeek.week, nextWeek.year)}
            disabled={!nextWeek}
            className="h-11 w-11 rounded-xl border border-border/70 bg-secondary/60 flex items-center justify-center disabled:opacity-25 active:bg-muted transition-colors shrink-0"
            aria-label="Semaine suivante"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
        {recap && (
          <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap border-t border-border/40 bg-background/40 px-3.5 py-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground/80">
              <CalendarRange className="h-3.5 w-3.5 text-primary" />
              {sessions.length} séance{sessions.length > 1 ? "s" : ""}
            </span>
            {recap.totalSec > 0 && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground/80">
                <Timer className="h-3.5 w-3.5 text-primary" />
                ~{formatShortDuration(recap.totalSec)}
              </span>
            )}
            <span className="flex-1" />
            <div className="flex items-center gap-1.5">
              {(["renfo", "cardio", "recup"] as const)
                .filter((t) => recap.counts[t] > 0)
                .map((t) => {
                  const cfg = SESSION_TYPE_CONFIG[t];
                  return (
                    <span key={t} className={cn("inline-flex items-center gap-1 text-[11px] font-bold rounded-full px-2 py-0.5 border", cfg.color)}>
                      <span className="leading-none">{cfg.emoji}</span>
                      {recap.counts[t]}
                    </span>
                  );
                })}
            </div>
          </div>
        )}
      </div>

      {/* ── Copier une semaine (précédente ou au choix) ─────────────────── */}
      {!isValidated && hasPreviousWeeks && (onCopyPreviousWeek || onOpenCopyDialog) && (
        <div className="flex items-center gap-2 mb-3">
          {onCopyPreviousWeek && (
            <button
              onClick={onCopyPreviousWeek}
              className="flex-1 h-10 rounded-xl border border-primary/40 bg-primary/5 text-primary flex items-center justify-center gap-1.5 text-xs font-semibold active:bg-primary/15 transition-colors"
            >
              <Copy className="h-3.5 w-3.5" />
              Copier S précédente
            </button>
          )}
          {onOpenCopyDialog && (
            <button
              onClick={onOpenCopyDialog}
              className="flex-1 h-10 rounded-xl border border-border/70 bg-secondary/60 text-foreground/80 flex items-center justify-center gap-1.5 text-xs font-semibold active:bg-muted transition-colors"
            >
              <CalendarRange className="h-3.5 w-3.5" />
              Copier une semaine…
            </button>
          )}
        </div>
      )}

      {/* ── Coller une séance copiée (depuis un autre athlète) ───────────── */}
      {!isValidated && clipboardSessionName && onPasteSession && (
        <button
          onClick={onPasteSession}
          className="w-full h-9 rounded-xl border border-primary/40 text-primary flex items-center justify-center gap-1.5 text-xs font-medium active:bg-primary/10 transition-colors mb-3"
        >
          <ClipboardPaste className="h-3.5 w-3.5" />
          Coller « {clipboardSessionName} »
        </button>
      )}

      {/* ── Liste des séances ───────────────────────────────────────────── */}
      <div className="space-y-3 flex-1 pb-48 sm:pb-4">
        {sessions.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 gap-4 text-muted-foreground">
            <div className="h-16 w-16 rounded-2xl bg-secondary flex items-center justify-center">
              <Dumbbell className="h-8 w-8 opacity-40" />
            </div>
            <div className="text-center">
              <p className="font-medium">Aucune séance cette semaine</p>
              <p className="text-sm opacity-70 mt-1">Crée ta première séance en un tap</p>
            </div>
            {!isValidated && (
              <Button onClick={() => setShowCreateSheet(true)} className="h-12 px-5 rounded-2xl gap-2">
                <Plus className="h-5 w-5" />
                Nouvelle séance
              </Button>
            )}
          </div>
        ) : (
          sessions.map((session) => (
            <SessionCard
              key={session.id}
              session={session}
              exercises={sessionExercises[session.id] || []}
              isValidated={isValidated}
              athleteVma={athleteVma}
              athleteFcMax={athleteFcMax}
              athleteFcRepos={athleteFcRepos}
              libraryExercises={libraryExercises}
              copiedWeekFeedback={copiedWeekFeedback}
              onSerieDetailChange={(exId, si, field, value) => onSerieDetailChange(session.id, exId, si, field, value)}
              onDelete={(e) => onDeleteSession(session.id, e)}
              onAddExercise={() => onAddExercise(session.id)}
              onDeleteExercise={(exId) => onDeleteExercise(session.id, exId)}
              onExerciseChange={(exId, field, value) => onExerciseChange(session.id, exId, field, value)}
              onToggleSuperSet={onToggleSuperSet ? (exId) => onToggleSuperSet(session.id, exId) : undefined}
              onNoteChange={onSessionNoteChange ? (note) => onSessionNoteChange(session.id, note) : undefined}
              onCopySession={onCopySession ? () => onCopySession(session.id) : undefined}
              onDurationChange={onSessionDurationChange ? (m) => onSessionDurationChange(session.id, m) : undefined}
              onUnlock={onUnvalidate}
              isOpen={openId === session.id}
              onOpenChange={(o) => setOpenId(o ? session.id : null)}
              autoOpenExerciseId={autoOpenExercise?.sessionId === session.id ? autoOpenExercise.exerciseId : null}
              onAutoOpenConsumed={onAutoOpenConsumed}
            />
          ))
        )}

        {/* Accès création toujours visible (jamais caché derrière un bouton flottant) */}
        {!isValidated && sessions.length > 0 && (
          <button
            onClick={() => setShowCreateSheet(true)}
            className="w-full h-12 rounded-2xl border-2 border-dashed border-primary/40 text-primary flex items-center justify-center gap-2 text-sm font-semibold active:bg-primary/10 transition-colors"
          >
            <Plus className="h-5 w-5" />
            Nouvelle séance
          </button>
        )}
      </div>

      {/* ── FAB + Sauvegarder ───────────────────────────────────────────── */}
      {!isValidated && (
        <div className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] right-4 sm:bottom-6 flex flex-col gap-3 z-30">
          {sessions.length > 0 && (
            <Button
              onClick={onSave}
              disabled={isSaving}
              size="sm"
              className="h-12 px-4 rounded-2xl shadow-lg gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              <Save className="h-4 w-4" />
              {isSaving ? "…" : "Sauver"}
            </Button>
          )}
          <button
            onClick={() => setShowCreateSheet(true)}
            className="h-14 w-14 rounded-2xl bg-primary text-primary-foreground shadow-lg flex items-center justify-center active:scale-95 transition-transform"
            aria-label="Créer une séance"
          >
            <Plus className="h-7 w-7" />
          </button>
        </div>
      )}

      {/* ── Sheet création de séance ─────────────────────────────────────── */}
      <Sheet open={showCreateSheet} onOpenChange={setShowCreateSheet}>
        <SheetContent side="bottom" className="rounded-t-2xl p-0">
          <SheetHeader className="px-5 pt-5 pb-3 border-b border-border/40 text-left">
            <SheetTitle className="text-base">Nouvelle séance</SheetTitle>
            <p className="text-xs text-muted-foreground">Choisis le type de séance à programmer</p>
          </SheetHeader>
          <div className="px-5 py-5 space-y-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            {([
              { type: "renfo" as const, desc: "Musculation, exercices, séries & charges" },
              { type: "cardio" as const, desc: "Course, vélo ou natation à l'allure" },
              { type: "recup" as const, desc: "Mobilité, étirements, yoga…" },
            ]).map(({ type, desc }) => {
              const cfg = SESSION_TYPE_CONFIG[type];
              const Icon = cfg.icon;
              // Pour le cardio : choix du sport (course / vélo / natation)
              if (type === "cardio") {
                const sports: { key: "course" | "velo" | "natation"; label: string; Icon: typeof Heart }[] = [
                  { key: "course", label: "Course", Icon: Heart },
                  { key: "velo", label: "Vélo", Icon: Bike },
                  { key: "natation", label: "Natation", Icon: Waves },
                ];
                return (
                  <div key={type} className={cn("w-full rounded-2xl border-2 p-3.5 space-y-3", cfg.color)}>
                    <div className="flex items-center gap-3">
                      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-background/40 shrink-0">
                        <Icon className="h-5 w-5" />
                      </span>
                      <div className="text-left min-w-0">
                        <p className="font-bold text-sm">{cfg.emoji} {cfg.createLabel}</p>
                        <p className="text-[11px] font-normal opacity-70 truncate">{desc}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {sports.map((s) => (
                        <button
                          key={s.key}
                          onClick={() => { createSession("cardio", s.key); setShowCreateSheet(false); }}
                          className="h-14 rounded-xl bg-background/60 border border-border/60 flex flex-col items-center justify-center gap-1 active:scale-[0.97] transition-transform"
                        >
                          <s.Icon className="h-4 w-4" />
                          <span className="text-[11px] font-medium">{s.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              }
              return (
                <button
                  key={type}
                  onClick={() => { createSession(type); setShowCreateSheet(false); }}
                  className={cn(
                    "w-full rounded-2xl border-2 flex items-center gap-3.5 p-3.5 active:scale-[0.98] transition-transform",
                    cfg.color,
                  )}
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-background/40 shrink-0">
                    <Icon className="h-5 w-5" />
                  </span>
                  <div className="text-left min-w-0">
                    <p className="font-bold text-sm">{cfg.emoji} {cfg.createLabel}</p>
                    <p className="text-[11px] font-normal opacity-70 truncate">{desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
