import { useState, useEffect, useRef, type ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useParams, useNavigate } from "react-router-dom";
import { Slider } from "@/components/ui/slider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { parseRecupSeconds } from "@/lib/parseRecup";
import { Plus, Minus, Play, Pause, RotateCcw, Video, Zap, Weight, Repeat, Clock, Timer, ArrowLeft, MessageSquare, Check, ChevronDown, ChevronUp, PersonStanding, X } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { ExerciseFeedbackDialog } from "@/components/ExerciseFeedbackDialog";
import { CelebrationOverlay } from "@/components/CelebrationOverlay";
import { TimerOverlay } from "@/components/TimerOverlay";
import { TempoExplanationDialog } from "@/components/TempoExplanationDialog";
import { RPEExplanationDialog } from "@/components/RPEExplanationDialog";
import { MuscleBodyView } from "@/components/MuscleBodySelector";
import { calculate1RM, parseWeight, parseReps, shouldRecordMax } from "@/lib/maxCalculations";
import { UniversalTimer, UniversalTimerRef } from "@/components/UniversalTimer";
import { GuidedOverlay, type GuidedStep } from "@/components/GuidedOverlay";
import { FloatingSessionTimer } from "@/components/FloatingSessionTimer";
import { useWakeLock } from "@/hooks/useWakeLock";
import { SendVideoDialog } from "@/components/SendVideoDialog";
import { ExerciseRPEHistoryChart } from "@/components/ExerciseRPEHistoryChart";
import { BarChart3 } from "lucide-react";
import { formatDurationSec } from "@/lib/formatDuration";
import { unitModeOf, unitLabel } from "@/lib/exerciseUnit";
import { SoundSystem } from "@/lib/soundSystem";
import { ExerciseVideoDialog } from "@/components/ExerciseVideoDialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface SerieValidation {
  validated: boolean;
  rpe: number | null;
  actual_reps?: string | null;
  actual_charge?: string | null;
  modification_type?: "failure" | "too_easy" | null;
}

/** Bloc statistique lisible : petit label au-dessus, valeur en gras dessous. */
const RPE_WORDS: Record<number, string> = {
  1: "Repos",
  2: "Très facile",
  3: "Facile",
  4: "Confortable",
  5: "Modéré",
  6: "Soutenu",
  7: "Difficile",
  8: "Intense",
  9: "Extrême",
  10: "Maximal",
};
const rpeWord = (v: number) => RPE_WORDS[Math.round(v)] || `${v}/10`;

/**
 * Échelle A — efforts musculation (renfo / force). Source : échelles-rpe-cdo.md
 * Reps en réserve pour la zone haute (7→3, 8→2, 9→1, 10→0). null en dessous de 7.
 */
const rpeReserve = (v: number): number | null => {
  const r = Math.round(v);
  return r >= 7 && r <= 10 ? 10 - r : null;
};
const rpeColorFor = (v: number) => (v < 5 ? "#22c55e" : v <= 6 ? "#eab308" : v <= 8 ? "#f97316" : "#ef4444");

function StatBlock({ label, value, className }: { label: string; value: ReactNode; className?: string }) {
  return (
    <div className="flex flex-col leading-none">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className={`text-sm font-bold ${className || "text-foreground"}`}>{value}</span>
    </div>
  );
}

export default function ExerciceDetail() {
  // Keep screen on during workout
  useWakeLock(true);
  const { exerciceId } = useParams();
  const navigate = useNavigate();
  const [exercise, setExercise] = useState<any>(null);
  const [muscles, setMuscles] = useState<{ principal: string | null; secondary: string[] }>({ principal: null, secondary: [] });
  const [musclesOpen, setMusclesOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [guidedSteps, setGuidedSteps] = useState<GuidedStep[]>([]);
  const [guidedOpen, setGuidedOpen] = useState(false);
  const [serieComments, setSerieComments] = useState<Record<number, string>>({});
  const [guidedComment, setGuidedComment] = useState("");
  const [completedSets, setCompletedSets] = useState(0);
  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [timeRemaining, setTimeRemaining] = useState(0);
  const [timerStartTimestamp, setTimerStartTimestamp] = useState<number | null>(null);
  const [targetDuration, setTargetDuration] = useState(0);
  // Ref pour éviter que loadExerciseDetail écrase un timer déjà initialisé (closure stale)
  const timerInitializedRef = useRef(false);
  const [timerInterval, setTimerInterval] = useState<ReturnType<typeof setInterval> | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [weekId, setWeekId] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [computedAvgRpe, setComputedAvgRpe] = useState<string | undefined>(undefined);
  const [showCelebration, setShowCelebration] = useState(false);
  const [showTimerOverlay, setShowTimerOverlay] = useState(false);
  const [coachName, setCoachName] = useState<string>("ton coach");
  const [coachId, setCoachId] = useState<string | null>(null);
  const { toast } = useToast();
  const timerRef = useRef<UniversalTimerRef>(null);
  const soundRef = useRef<SoundSystem | null>(null);
  const [showVideoDialog, setShowVideoDialog] = useState(false);
  const [athleteMaxes, setAthleteMaxes] = useState<Record<string, number>>({});

  // Serie-level validation
  const [serieValidations, setSerieValidations] = useState<SerieValidation[]>([]);
  const [editMode, setEditMode] = useState(false);
  const [rpeDialogOpen, setRpeDialogOpen] = useState(false);
  const [rpeDialogSerieIndex, setRpeDialogSerieIndex] = useState<number | null>(null);
  const [rpeInputValue, setRpeInputValue] = useState("");
  const [rpeActualReps, setRpeActualReps] = useState("");
  const [rpeActualCharge, setRpeActualCharge] = useState("");
  const [modificationType, setModificationType] = useState<"none" | "failure" | "too_easy">("none");
  const [reportActual, setReportActual] = useState(false); // l'athlète précise ce qu'il a réellement fait
  // "??" / range charge management
  const [isChargeRequired, setIsChargeRequired] = useState(false);
  const [chargeRangeOptions, setChargeRangeOptions] = useState<[string, string] | null>(null);
  const [suggestedCharge, setSuggestedCharge] = useState<string | null>(null);
  // range reps management
  const [isRepsRequired, setIsRepsRequired] = useState(false);
  const [repsRangeOptions, setRepsRangeOptions] = useState<[string, string] | null>(null);
  const [seriesCollapsed, setSeriesCollapsed] = useState(false);
  const [forceDetail, setForceDetail] = useState(false); // forcer l'affichage détaillé si séries identiques
  const [historyOpen, setHistoryOpen] = useState(false);
  const [coachNoteOpen, setCoachNoteOpen] = useState(false);

  // Vérifier si la récupération est en mode EMOM.
  // Robuste : on ignore les espaces et on regarde AUSSI les récup par série
  // (le coach peut mettre « EMOM » au niveau d'une série, pas de l'exercice),
  // pour que le bouton « Lancer l'EMOM » apparaisse dans tous les cas.
  const isEmomRecovery = (() => {
    const norm = (v: any) => String(v ?? "").trim().toLowerCase();
    if (norm(exercise?.recuperation) === "emom") return true;
    let details: any[] = [];
    try {
      details = !exercise?.serie_details
        ? []
        : (typeof exercise.serie_details === "string" ? JSON.parse(exercise.serie_details) : exercise.serie_details);
    } catch { details = []; }
    return Array.isArray(details) && details.some((s) => norm(s?.recuperation) === "emom");
  })();
  
  // Vérifier si l'exercice est en mode durée (Tabata)
  const isDurationMode = exercise?.is_duration === true;

  const loadAthleteMaxes = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data } = await supabase
      .from("exercise_maxes")
      .select("exercise_id, weight_kg, exercise_library(name)")
      .eq("athlete_id", user.id)
      .order("recorded_at", { ascending: false });
    if (data) {
      const maxMap: Record<string, number> = {};
      data.forEach((m: any) => {
        const name = m.exercise_library?.name;
        if (name && !maxMap[name]) maxMap[name] = m.weight_kg;
      });
      setAthleteMaxes(maxMap);
    }
  };

  const getPercentSuggestion = (charge: string, exerciseName: string): string | null => {
    if (!charge) return null;
    let pct: number | null = null;
    const matchPercent = charge.match(/(\d+\.?\d*)\s*%/);
    if (matchPercent) {
      pct = parseFloat(matchPercent[1]);
    } else {
      const trimmed = charge.trim();
      if (/^\d+\.?\d*$/.test(trimmed)) {
        const val = parseFloat(trimmed);
        if (val > 0 && val <= 100) pct = val;
      }
    }
    if (pct === null || isNaN(pct) || pct <= 0) return null;
    const max1RM = athleteMaxes[exerciseName];
    if (!max1RM) return null;
    const suggested = Math.round((max1RM * pct / 100) * 2) / 2;
    return `≈${suggested}kg`;
  };

  const handleLaunchEmom = () => {
    const totalSets = exercise?.series ? parseInt(exercise.series) : 1;
    timerRef.current?.openWithSettings({
      type: 'emom',
      emomInterval: 60,
      rounds: totalSets,
    });
  };

  const handleLaunchTabata = () => {
    const totalSets = exercise?.series ? parseInt(exercise.series) : 1;
    const workTime = exercise?.reps ? parseInt(exercise.reps) : 20;
    const restTime = exercise?.recuperation ? parseRecuperationTime(exercise.recuperation) : 10;
    
    timerRef.current?.openWithSettings({
      type: 'tabata',
      workTime: workTime,
      restTime: restTime,
      rounds: totalSets,
      // Auto : si l'exo est « par côté », enchaîne côté 1 → pause → côté 2 → récup
      perSide: exercise?.per_side === true,
    });
  };

  // Détails par série (parse robuste)
  const parseSerieDetails = (): any[] => {
    if (!exercise?.serie_details) return [];
    try {
      return typeof exercise.serie_details === 'string'
        ? JSON.parse(exercise.serie_details)
        : exercise.serie_details;
    } catch { return []; }
  };

  // Nombre de séries : max entre le compteur "series" et le nombre de détails
  // (évite de perdre des séries si les deux sont désynchronisés).
  const getTotalSets = (): number => {
    const bySeries = exercise?.series ? parseInt(exercise.series) : 0;
    const byDetails = parseSerieDetails().length;
    return Math.max(bySeries || 0, byDetails || 0);
  };

  // Build series data from exercise
  const getSeriesData = () => {
    if (!exercise) return [];

    const details = parseSerieDetails();
    const totalSets = getTotalSets();
    if (totalSets === 0) return [];

    const series = [];
    for (let i = 0; i < totalSets; i++) {
      const detail = details[i] || {};
      series.push({
        reps: detail.reps || exercise.reps || "",
        charge: detail.charge || exercise.charge || "",
        rpe: detail.rpe || exercise.rpe || "",
        tempo: detail.tempo || exercise.tempo || "",
        commentaire: detail.commentaire || "",
        recuperation: detail.recuperation || "",
      });
    }
    return series;
  };

  // Post-it "note du coach" : n'apparaît à l'ouverture QUE si aucune série n'est déjà validée
  useEffect(() => {
    if (!exercise?.commentaire) { setCoachNoteOpen(false); return; }
    let anyValidated = false;
    let db = (exercise as any).serie_rpe_details;
    if (typeof db === "string") { try { db = JSON.parse(db); } catch { db = null; } }
    if (Array.isArray(db) && db.some((d: any) => d && d.rpe != null)) anyValidated = true;
    if ((exercise as any).sportif_rpe != null) anyValidated = true;
    if (!anyValidated) {
      const saved = localStorage.getItem(`serie-validations-${exerciceId}`);
      if (saved) { try { const p = JSON.parse(saved); if (Array.isArray(p) && p.some((s: any) => s.validated)) anyValidated = true; } catch { /* ignore */ } }
    }
    setCoachNoteOpen(!anyValidated);
  }, [exercise?.id]);

  // Initialize serie validations when exercise loads
  useEffect(() => {
    if (exercise) {
      const totalSets = getTotalSets();
      // 1) Priorité : RPE déjà rempli par l'athlète (séance validée) depuis la BDD
      let dbDetails = (exercise as any).serie_rpe_details;
      if (typeof dbDetails === "string") { try { dbDetails = JSON.parse(dbDetails); } catch { dbDetails = null; } }
      if (Array.isArray(dbDetails) && dbDetails.some((d: any) => d && d.rpe != null)) {
        const vals = Array.from({ length: totalSets }, (_, i) => {
          const d = dbDetails[i];
          return d && d.rpe != null
            ? { validated: true, rpe: d.rpe ?? null, actual_reps: d.actual_reps ?? null, actual_charge: d.actual_charge ?? null, modification_type: d.modification_type ?? null }
            : { validated: false, rpe: null };
        });
        setSerieValidations(vals);
        setCompletedSets(vals.filter((v) => v.validated).length);
        return;
      }
      // 2) Sinon RPE global (fallback) appliqué à toutes les séries
      const globalRpe = (exercise as any).sportif_rpe;
      if (globalRpe != null && totalSets > 0) {
        const vals = Array.from({ length: totalSets }, () => ({ validated: true, rpe: Number(globalRpe), actual_reps: null, actual_charge: null, modification_type: null }));
        setSerieValidations(vals);
        setCompletedSets(totalSets);
        return;
      }
      // 3) Sinon reprise d'une session en cours depuis localStorage
      const savedValidations = localStorage.getItem(`serie-validations-${exerciceId}`);
      if (savedValidations) {
        try {
          const parsed = JSON.parse(savedValidations);
          if (Array.isArray(parsed) && parsed.length === totalSets) {
            setSerieValidations(parsed);
            setCompletedSets(parsed.filter((s: SerieValidation) => s.validated).length);
            return;
          }
        } catch (e) {}
      }
      setSerieValidations(Array.from({ length: totalSets }, () => ({ validated: false, rpe: null })));
    }
  }, [exercise?.id]);

  // Save serie validations to localStorage
  useEffect(() => {
    if (exerciceId && serieValidations.length > 0) {
      localStorage.setItem(`serie-validations-${exerciceId}`, JSON.stringify(serieValidations));
    }
  }, [serieValidations, exerciceId]);

  useEffect(() => {
    loadExerciseDetail();
    loadCoachInfo();
    loadAthleteMaxes();

    // Restaurer les données sauvegardées
    const savedData = localStorage.getItem(`exercise-progress-${exerciceId}`);
    if (savedData) {
      try {
        const parsed = JSON.parse(savedData);
        if (parsed.completedSets !== undefined) setCompletedSets(parsed.completedSets);

        // Restaurer le timer avec recalcul basé sur timestamp
        if (parsed.isTimerRunning && parsed.timerStartTimestamp && parsed.targetDuration) {
          const now = Date.now();
          const elapsedSeconds = Math.floor((now - parsed.timerStartTimestamp) / 1000);
          const remaining = Math.max(0, parsed.targetDuration - elapsedSeconds);

          if (remaining > 0) {
            timerInitializedRef.current = true; // empêche loadExerciseDetail d'écraser
            setTimeRemaining(remaining);
            setTimerStartTimestamp(parsed.timerStartTimestamp);
            setTargetDuration(parsed.targetDuration);
            setIsTimerRunning(true);
            setShowTimerOverlay(true);

            const interval = setInterval(() => {
              const currentElapsed = Math.floor((Date.now() - parsed.timerStartTimestamp) / 1000);
              const currentRemaining = Math.max(0, parsed.targetDuration - currentElapsed);
              setTimeRemaining(currentRemaining);
              if (currentRemaining === 0) {
                clearInterval(interval);
                setIsTimerRunning(false);
                setTimerStartTimestamp(null);
              }
            }, 100);
            setTimerInterval(interval);
          } else {
            // Timer expiré pendant l'absence : marquer quand même comme initialisé
            timerInitializedRef.current = true;
            setTimeRemaining(0);
          }
        } else if (parsed.timeRemaining !== undefined) {
          timerInitializedRef.current = true;
          setTimeRemaining(parsed.timeRemaining);
        }
      } catch (error) {
        console.error("Erreur lors de la restauration:", error);
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      // Resynchronise le timer depuis le timestamp persisté (évite la closure stale de loadExerciseDetail)
      const snap = localStorage.getItem(`exercise-progress-${exerciceId}`);
      if (snap) {
        try {
          const p = JSON.parse(snap);
          if (p.isTimerRunning && p.timerStartTimestamp && p.targetDuration) {
            const elapsed = Math.floor((Date.now() - p.timerStartTimestamp) / 1000);
            const remaining = Math.max(0, p.targetDuration - elapsed);
            setTimeRemaining(remaining);
            if (remaining <= 0) {
              setIsTimerRunning(false);
              setTimerStartTimestamp(null);
            }
          }
        } catch { /* ignore */ }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      if (timerInterval) clearInterval(timerInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      try { soundRef.current?.close(); soundRef.current = null; } catch { /* ignore */ }
    };
  }, [exerciceId]);

  const loadCoachInfo = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: relationship } = await supabase
      .from("coach_athlete_relationships")
      .select("coach_id")
      .eq("athlete_id", user.id)
      .eq("status", "approved")
      .single();

    if (relationship?.coach_id) {
      setCoachId(relationship.coach_id);
      
      const { data: profile } = await supabase
        .from("user_profiles")
        .select("first_name, last_name")
        .eq("id", relationship.coach_id)
        .single();

      if (profile) {
        setCoachName(profile.first_name || "ton coach");
      }
    }
  };

  // Sauvegarder automatiquement la progression
  useEffect(() => {
    if (exerciceId) {
      const dataToSave = {
        completedSets,
        timeRemaining,
        isTimerRunning,
        timerStartTimestamp,
        targetDuration,
      };
      localStorage.setItem(`exercise-progress-${exerciceId}`, JSON.stringify(dataToSave));
    }
  }, [completedSets, timeRemaining, isTimerRunning, timerStartTimestamp, targetDuration, exerciceId]);

  useEffect(() => {
    if (timeRemaining <= 0 && isTimerRunning) {
      setIsTimerRunning(false);
      setTimerStartTimestamp(null);
      if (timerInterval) clearInterval(timerInterval);
    }
  }, [timeRemaining, isTimerRunning]);

  const loadExerciseDetail = async () => {
    setLoading(true);

    const { data, error } = await supabase.from("session_exercises").select("*").eq("id", exerciceId).single();

    if (error) {
      console.error("Erreur lors du chargement de l'exercice:", error);
    } else {
      setExercise(data);
      setSessionId(data.session_id);
      if (data.session_id) {
        const { data: sessionRow } = await supabase
          .from("training_sessions")
          .select("week_id")
          .eq("id", data.session_id)
          .maybeSingle();
        if (sessionRow?.week_id) setWeekId(sessionRow.week_id);
      }
      if (data.recuperation && !timerInitializedRef.current) {
        const recupSec = parseRecuperationTime(data.recuperation);
        setTimeRemaining(recupSec);
        setTargetDuration(recupSec);
        timerInitializedRef.current = true;
      }

      if (data.exercice) {
        const { data: libraryData } = await supabase
          .from("exercise_library")
          .select("video_url, muscle_principal, muscles_second")
          .eq("name", data.exercice)
          .maybeSingle();

        if (libraryData?.video_url) {
          setVideoUrl(libraryData.video_url);
        }
        setMuscles({
          principal: libraryData?.muscle_principal ?? null,
          secondary: (libraryData?.muscles_second as string[] | null) ?? [],
        });
      }
    }

    setLoading(false);
  };

  const parseRecuperationTime = (recup: string): number => parseRecupSeconds(recup);

  const formatTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  // Start recovery timer helper
  const startRecoveryTimer = (serieRecupOverride?: string) => {
    const recup = serieRecupOverride || exercise?.recuperation;
    if (!recup) return;
    const recupNorm = String(recup).trim().toLowerCase();
    if (recupNorm === 'emom' || recupNorm === "0s" || recupNorm === "0") return;

    if (timerInterval) {
      clearInterval(timerInterval);
      setTimerInterval(null);
    }

    const recuperationTime = parseRecuperationTime(recup);
    const now = Date.now();

    timerInitializedRef.current = true;
    setTimeRemaining(recuperationTime);
    setTargetDuration(recuperationTime);
    setTimerStartTimestamp(now);
    setIsTimerRunning(true);

    // Signaux sonores comme les autres minuteurs (bips sur les 3 dernières sec + fin de récup).
    // Instancié ici (dans un geste utilisateur) pour que l'AudioContext puisse démarrer.
    if (!soundRef.current) {
      try { soundRef.current = new SoundSystem("gym"); } catch { /* audio indispo */ }
    }
    // Débloque uniquement l'audio synthétisé (bips + BIIIP de fin). On ne "prime"
    // PLUS les clips : cela jouait le son de fin au lancement de la récup.
    soundRef.current?.prime?.();
    let lastWhole = recuperationTime;

    const interval = setInterval(() => {
      const elapsedSeconds = Math.floor((Date.now() - now) / 1000);
      const remaining = Math.max(0, recuperationTime - elapsedSeconds);
      setTimeRemaining(remaining);

      // Signal à 10 s de la fin (préavis) puis signal de fin — une seule fois par seconde franchie
      if (remaining !== lastWhole) {
        if (remaining === 10) {
          try { soundRef.current?.beep(880, 0.12); } catch { /* ignore */ }
        } else if (remaining === 0) {
          try { soundRef.current?.go(); } catch { /* ignore */ }
        }
        lastWhole = remaining;
      }

      if (remaining === 0) {
        setIsTimerRunning(false);
        setTimerStartTimestamp(null);
        clearInterval(interval);
      }
    }, 100);
    setTimerInterval(interval);

    setShowTimerOverlay(true);
  };

  // Handle clicking validate on a serie
  const handleValidateSerie = (serieIndex: number) => {
    setRpeDialogSerieIndex(serieIndex);
    // Pre-fill with coach's RPE for this serie, or default to 7
    const coachRpe = seriesData[serieIndex]?.rpe;
    const defaultVal = coachRpe ? String(Math.min(10, Math.max(1, parseInt(coachRpe)))) : "7";
    setRpeInputValue(defaultVal);

    // Detect "??" or range (e.g. "25-30") charge → required input
    const serieCharge = (seriesData[serieIndex]?.charge || exercise?.charge || "").trim();
    const chargeRangeMatch = serieCharge.match(/^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/);
    const chargeIsUnknown = serieCharge === "??" || !!chargeRangeMatch;
    setIsChargeRequired(chargeIsUnknown);
    setChargeRangeOptions(chargeRangeMatch ? [chargeRangeMatch[1].replace(",", "."), chargeRangeMatch[2].replace(",", ".")] : null);

    // Detect range reps (e.g. "8-10") → required input
    const serieReps = (seriesData[serieIndex]?.reps || exercise?.reps || "").trim();
    const repsRangeMatch = serieReps.match(/^(\d+)\s*-\s*(\d+)$/);
    setIsRepsRequired(!!repsRangeMatch);
    setRepsRangeOptions(repsRangeMatch ? [repsRangeMatch[1], repsRangeMatch[2]] : null);

    // Pre-fill charge with suggestion from previous serie (if any)
    setRpeActualCharge(chargeIsUnknown && suggestedCharge ? suggestedCharge : "");
    setRpeActualReps("");
    setModificationType("none");
    setReportActual(false);
    setRpeDialogOpen(true);
  };

  // Handle RPE submission for a serie
  const handleRpeSubmit = () => {
    const rpeNumber = Number(rpeInputValue) || 5;
    if (rpeNumber < 1 || rpeNumber > 10) {
      toast({ title: "RPE invalide", description: "Le RPE doit être entre 1 et 10", variant: "destructive" });
      return;
    }
    if (rpeDialogSerieIndex === null) return;

    // Validate mandatory charge when coach set "??" or range
    if (isChargeRequired && !rpeActualCharge.trim()) {
      toast({ title: "Charge requise", description: "Indique la charge que tu as utilisée pour cette série", variant: "destructive" });
      return;
    }
    // Validate mandatory reps when coach set a range
    if (isRepsRequired && !rpeActualReps.trim()) {
      toast({ title: "Reps requises", description: "Indique le nombre de répétitions que tu as réalisées", variant: "destructive" });
      return;
    }

    const hasModif = reportActual || modificationType !== "none";
    // actual_charge: always saved when required, otherwise only on modification
    const actualCharge = isChargeRequired && rpeActualCharge.trim()
      ? rpeActualCharge.trim()
      : (hasModif && rpeActualCharge.trim() ? rpeActualCharge.trim() : null);
    // actual_reps: always saved when required, otherwise only on modification
    const actualReps = isRepsRequired && rpeActualReps.trim()
      ? rpeActualReps.trim()
      : (hasModif && rpeActualReps.trim() ? rpeActualReps.trim() : null);

    // Déduire automatiquement moins/plus en comparant le réel au prévu
    const cs = seriesData[rpeDialogSerieIndex];
    const presReps = parseFloat((cs?.reps || exercise?.reps || "").toString());
    const presCharge = parseFloat((cs?.charge || exercise?.charge || "").toString());
    const aReps = parseFloat(actualReps ?? "");
    const aCharge = parseFloat(actualCharge ?? "");
    const less = (!isNaN(aReps) && !isNaN(presReps) && aReps < presReps) || (!isNaN(aCharge) && !isNaN(presCharge) && aCharge < presCharge);
    const more = (!isNaN(aReps) && !isNaN(presReps) && aReps > presReps) || (!isNaN(aCharge) && !isNaN(presCharge) && aCharge > presCharge);
    const derivedModif: "failure" | "too_easy" | null = less ? "failure" : more ? "too_easy" : null;

    const newValidations = [...serieValidations];
    const entry = {
      validated: true,
      rpe: rpeNumber,
      actual_reps: actualReps,
      actual_charge: actualCharge,
      modification_type: derivedModif,
    };
    if (isEmomRecovery) {
      // EMOM : une seule note de fatigue → valide toutes les séries d'un coup
      for (let i = 0; i < seriesData.length; i++) newValidations[i] = { ...entry };
    } else {
      newValidations[rpeDialogSerieIndex] = entry;
    }
    setSerieValidations(newValidations);
    setCompletedSets(newValidations.filter(s => s.validated).length);

    // Propagate charge as suggestion for next series
    if (isChargeRequired && rpeActualCharge.trim()) {
      setSuggestedCharge(rpeActualCharge.trim());
    }

    setRpeDialogOpen(false);
    setRpeDialogSerieIndex(null);
    setRpeInputValue("");
    setRpeActualReps("");
    setRpeActualCharge("");
    setModificationType("none");
    setReportActual(false);
    setIsChargeRequired(false);
    setChargeRangeOptions(null);
    setIsRepsRequired(false);
    setRepsRangeOptions(null);

    // S'agit-il d'une simple MODIFICATION d'une série déjà validée ? (pas de récup dans ce cas)
    const wasAlreadyValidated = serieValidations[rpeDialogSerieIndex]?.validated === true;

    // Check if this was the last serie
    const allNowValidated = newValidations.every(s => s.validated);
    if (allNowValidated && newValidations.length > 0) {
      // Compute average RPE and auto-open feedback dialog
      const avgRpe = Math.round(newValidations.reduce((sum, s) => sum + (s.rpe || 0), 0) / newValidations.length);
      setComputedAvgRpe(avgRpe.toString());
      setDialogOpen(true);
    } else if (!wasAlreadyValidated && !editMode) {
      // Nouvelle validation de série → on lance la récup (pas lors d'une modif)
      const serieData = seriesData[rpeDialogSerieIndex];
      const serieRecup = serieData?.recuperation || undefined;
      startRecoveryTimer(serieRecup);
    }
  };

  // Validation rapide d'une série depuis le minuteur (RPE saisi pendant la récup).
  // round = numéro de tour (1-based) ; index = round - 1.
  const validateSerieFromTimer = (index: number, rpe: number) => {
    if (index < 0) return;
    setSerieValidations((prev) => {
      if (index >= prev.length || !prev[index] || prev[index].validated) return prev;
      const nv = [...prev];
      nv[index] = { validated: true, rpe, actual_reps: null, actual_charge: null, modification_type: null };
      setCompletedSets(nv.filter((s) => s.validated).length);
      const allNow = nv.every((s) => s.validated);
      if (allNow && nv.length > 0) {
        const avgRpe = Math.round(nv.reduce((sum, s) => sum + (s.rpe || 0), 0) / nv.length);
        setComputedAvgRpe(avgRpe.toString());
        setDialogOpen(true);
      }
      return nv;
    });
    toast({ title: `Série ${index + 1} validée`, description: `RPE ressenti : ${rpe}` });
  };

  // ── Mode guidé pas-à-pas ──
  const guidedCommentsRef = useRef<Record<number, string>>({});
  // Valide une série depuis le mode guidé (reps/charge réalisées, RPE/commentaire ajoutés après en récup).
  const validateSerieGuided = (index: number, data: { reps?: string; charge?: string }) => {
    if (index < 0) return;
    setSerieValidations((prev) => {
      if (index >= prev.length || !prev[index]) return prev;
      const nv = [...prev];
      nv[index] = {
        ...nv[index],
        validated: true,
        actual_reps: data.reps?.trim() || nv[index].actual_reps || null,
        actual_charge: data.charge?.trim() || nv[index].actual_charge || null,
      };
      setCompletedSets(nv.filter((s) => s.validated).length);
      return nv;
    });
  };
  // Ajoute/actualise le RPE d'une série (pendant la récup guidée).
  const setSerieRpeGuided = (index: number, rpe: number) => {
    setSerieValidations((prev) => {
      if (index < 0 || index >= prev.length || !prev[index]) return prev;
      const nv = [...prev];
      nv[index] = { ...nv[index], validated: true, rpe };
      const allNow = nv.every((s) => s.validated);
      if (allNow && nv.length > 0) {
        const avg = Math.round(nv.reduce((s, v) => s + (v.rpe || 0), 0) / nv.length);
        setComputedAvgRpe(avg.toString());
      }
      return nv;
    });
  };
  // « Pas fait » → marque l'exercice non effectué (remonté au coach) et ferme le guidé.
  const skipExerciseGuided = async () => {
    setGuidedOpen(false);
    const { error } = await supabase.from("session_exercises").update({ skipped: true }).eq("id", exerciceId);
    if (error) { toast({ title: "Erreur", description: "Action impossible", variant: "destructive" }); return; }
    toast({ title: "Noté", description: "Le coach verra que cet exercice n'a pas été fait" });
  };
  // Construit les étapes du mode guidé à partir des séries.
  const buildGuidedSteps = (sData: any[]): GuidedStep[] => {
    const steps: GuidedStep[] = [];
    const n = sData.length;
    const exName = exercise?.exercice || "Exercice";
    const isDur = exercise?.is_duration === true;
    const valOf = (s: any, f: string) => (s?.[f] ?? exercise?.[f] ?? "").toString().trim();
    const previewNext = (cur: any, nxt: any) => {
      const ch: string[] = [];
      const cr = valOf(cur, "reps"), nr = valOf(nxt, "reps");
      if (nr && cr !== nr) ch.push(`${isDur ? "durée" : exercise?.is_distance ? "distance" : (exercise as any)?.is_calories ? "kcal" : "reps"} ${nr}${isDur ? "s" : exercise?.is_distance ? "m" : (exercise as any)?.is_calories ? "kcal" : ""}`);
      const cc = valOf(cur, "charge"), nc = valOf(nxt, "charge");
      if (nc && cc !== nc) ch.push(`charge ${nc}${/^\d+(\.\d+)?$/.test(nc) ? " kg" : ""}`);
      const ct = valOf(cur, "tempo"), nt = valOf(nxt, "tempo");
      if (nt && ct !== nt) ch.push(`tempo ${nt}`);
      return ch.length ? `Change : ${ch.join(" · ")}` : "Série suivante identique";
    };
    sData.forEach((sd, i) => {
      // Reprise : on saute les séries déjà validées (le guidé ne repart pas à 0)
      if (serieValidations[i]?.validated) return;
      const chargeRaw = (sd.charge || exercise?.charge || "").toString().trim();
      const chargeNeedsInput = chargeRaw === "??" || /^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/.test(chargeRaw);
      const isPct = /%/.test(chargeRaw);
      const dur = isDur ? (parseInt(String(sd.reps || exercise?.reps)) || 0) : 0;
      const perSide = exercise?.per_side === true;
      const base = {
        exName, exNumber: 1, exColor: "#c9944a" as string,
        serieLabel: `Série ${i + 1} / ${n}`,
        isDuration: isDur, seconds: dur,
        targetReps: isDur ? undefined : String(sd.reps || exercise?.reps || ""),
        targetCharge: chargeNeedsInput || isPct ? "" : chargeRaw,
        chargeNeedsInput,
        refCharge: chargeNeedsInput ? "à définir" : (chargeRaw ? `${chargeRaw}${/^\d+(\.\d+)?$/.test(chargeRaw) ? " kg" : ""}` : undefined),
        refRpe: (sd.rpe || exercise?.rpe) ? String(sd.rpe || exercise?.rpe) : undefined,
        refTempo: (sd.tempo || exercise?.tempo) ? String(sd.tempo || exercise?.tempo) : undefined,
        videoUrl: videoUrl || undefined,
        isDistance: exercise?.is_distance === true,
        perSide,
        onSkip: () => skipExerciseGuided(),
      };
      const pushWork = (id: string, phaseLabel: string | undefined, withDone: boolean) => {
        const chained = steps.length > 0 && steps[steps.length - 1].type === "work";
        const firstDurWork = isDur && !steps.some((s) => s.type === "work" && s.isDuration);
        steps.push({
          ...base, id, type: "work", phaseLabel, phaseColor: "#52b788",
          autoStart: chained, prepSeconds: firstDurWork ? 10 : 0,
          onDone: withDone ? (d) => validateSerieGuided(i, d) : undefined,
        });
      };
      if (isDur && perSide) {
        // Deux côtés guidés, mais UNE seule validation (sur le côté 2) + UN seul RPE/commentaire
        pushWork(`w${i}a`, "🔥 Côté 1", false);
        pushWork(`w${i}b`, "🔥 Côté 2", true);
      } else {
        pushWork(`w${i}`, isDur ? "🔥 Vas-y" : undefined, true);
      }
      const recupSec = parseRecuperationTime(sd.recuperation || exercise?.recuperation || "");
      steps.push({
        id: `r${i}`, type: "recup", seconds: i < n - 1 ? recupSec : 0,
        nextLabel: i < n - 1 ? `Série ${i + 2}` : "Fin de l'exercice",
        nextPreview: i < n - 1 ? previewNext(sd, sData[i + 1]) : undefined,
        onRpe: (rpe) => setSerieRpeGuided(i, rpe),
        onComment: (text) => { guidedCommentsRef.current[i] = text; setSerieComments((p) => ({ ...p, [i]: text })); },
      });
    });
    return steps;
  };
  const startGuided = () => {
    const sData = getSeriesData();
    if (!sData.length) return;
    guidedCommentsRef.current = {};
    setSerieComments({});
    setGuidedComment("");
    setGuidedSteps(buildGuidedSteps(sData));
    setGuidedOpen(true);
  };
  // En fin de guidé : agrège les commentaires par série dans sportif_comment (vu par le coach).
  const finishGuided = async () => {
    const n = getSeriesData().length;
    const comments = guidedCommentsRef.current;
    if (!Object.values(comments).some((c) => c && c.trim()) || !exerciceId) return;
    const lines = Array.from({ length: n }, (_, i) => `- Série ${i + 1} : ${comments[i]?.trim() || "pas de commentaire"}`).join("\n");
    setGuidedComment(lines); // préremplit le bilan de fin
    await supabase.from("session_exercises").update({ sportif_comment: lines }).eq("id", exerciceId);
  };
  // Ouvre le bilan de fin APRÈS la fermeture du mode guidé (évite que le dialog bloque les RPE).
  const afterGuided = async () => {
    await finishGuided();
    setSerieValidations((prev) => {
      if (prev.length > 0 && prev.every((s) => s.validated)) {
        const avg = Math.round(prev.reduce((s, v) => s + (v.rpe || 0), 0) / prev.length);
        setComputedAvgRpe(avg.toString());
        setDialogOpen(true);
      }
      return prev;
    });
  };

  const startTimer = () => {
    if (!isTimerRunning && timeRemaining > 0) {
      const now = Date.now();
      setTimerStartTimestamp(now);
      setTargetDuration(timeRemaining);
      setIsTimerRunning(true);

      const interval = setInterval(() => {
        const elapsedSeconds = Math.floor((Date.now() - now) / 1000);
        const remaining = Math.max(0, timeRemaining - elapsedSeconds);
        setTimeRemaining(remaining);
        if (remaining === 0) {
          setIsTimerRunning(false);
          setTimerStartTimestamp(null);
          clearInterval(interval);
        }
      }, 100);
      setTimerInterval(interval);
    }
  };

  const pauseTimer = () => {
    if (timerInterval) {
      clearInterval(timerInterval);
      setTimerInterval(null);
    }
    if (timerStartTimestamp && targetDuration) {
      const elapsedSeconds = Math.floor((Date.now() - timerStartTimestamp) / 1000);
      const remaining = Math.max(0, targetDuration - elapsedSeconds);
      setTimeRemaining(remaining);
    }
    setIsTimerRunning(false);
    setTimerStartTimestamp(null);
  };

  const resetTimer = () => {
    setIsTimerRunning(false);
    setTimerStartTimestamp(null);
    if (timerInterval) {
      clearInterval(timerInterval);
      setTimerInterval(null);
    }
    if (exercise?.recuperation) {
      const recupTime = parseRecuperationTime(exercise.recuperation);
      timerInitializedRef.current = true;
      setTimeRemaining(recupTime);
      setTargetDuration(recupTime);
    }
  };

  const handleValidateFeedback = async (rpe: string, comment: string) => {
    const rpeValue = rpe ? parseInt(rpe) : null;

    // Garde-fou final : si le coach a mis une charge "??" ou une fourchette "X-X",
    // la charge réelle est OBLIGATOIRE pour chaque série. On bloque sinon.
    const chargeNeedsValue = (c: string) => {
      const t = (c || "").trim();
      return t === "??" || /^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/.test(t);
    };
    const missing = serieValidations.findIndex((sv, i) => {
      const prescribed = (seriesData[i]?.charge || exercise?.charge || "").toString();
      return chargeNeedsValue(prescribed) && !(sv.actual_charge && String(sv.actual_charge).trim());
    });
    if (missing !== -1) {
      toast({
        title: "Charge manquante",
        description: `Indique la charge utilisée pour la série ${missing + 1} avant de valider.`,
        variant: "destructive",
      });
      return;
    }

    // If we have per-serie RPEs, compute the average
    const serieRpes = serieValidations.filter(s => s.rpe !== null).map(s => s.rpe!);
    const finalRpe = serieRpes.length > 0 
      ? Math.round(serieRpes.reduce((a, b) => a + b, 0) / serieRpes.length)
      : rpeValue;

    // Build per-serie details for persistence (rpe + actual reps/charge if reported)
    const serieRpeDetails = serieValidations.map(s => ({
      rpe: s.rpe,
      actual_reps: s.actual_reps ?? null,
      actual_charge: s.actual_charge ?? null,
      modification_type: s.modification_type ?? null,
    }));

    const { error } = await supabase
      .from("session_exercises")
      .update({
        sportif_comment: comment.trim() || null,
        sportif_rpe: finalRpe,
        sportif_feedback_at: new Date().toISOString(),
        serie_rpe_details: serieRpeDetails,
        skipped: false, // valider un exercice annule un éventuel « non fait »
      } as any)
      .eq("id", exerciceId);

    if (error) {
      console.error("Erreur lors de la sauvegarde:", error);
      toast({
        title: "Erreur",
        description: "Impossible de sauvegarder vos données",
        variant: "destructive",
      });
      throw error;
    }

    // Calculer et enregistrer le max théorique si les conditions sont remplies
    if (exercise && finalRpe && shouldRecordMax(exercise.charge, exercise.reps, finalRpe)) {
      await recordTheoreticalMax(exercise, finalRpe);
    }

    // Nettoyer les données sauvegardées
    localStorage.removeItem(`exercise-progress-${exerciceId}`);
    localStorage.removeItem(`serie-validations-${exerciceId}`);

    setDialogOpen(false);
    setShowCelebration(true);
  };

  const recordTheoreticalMax = async (exercise: any, rpeValue: number) => {
    try {
      const weight = parseWeight(exercise.charge);
      const repsValue = parseReps(exercise.reps);
      if (!weight || !repsValue) return;

      const theoretical1RM = calculate1RM(weight, repsValue, rpeValue, exercise.tempo);

      const { data: libraryData } = await supabase
        .from("exercise_library")
        .select("id")
        .eq("name", exercise.exercice)
        .maybeSingle();

      if (!libraryData?.id) return;

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data: latestMax } = await supabase
        .from("exercise_maxes")
        .select("weight_kg, max_type, recorded_at")
        .eq("athlete_id", user.id)
        .eq("exercise_id", libraryData.id)
        .order("recorded_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const isNewRecord = !latestMax || theoretical1RM > latestMax.weight_kg;
      
      const { error: insertError } = await supabase.from("exercise_maxes").insert({
        athlete_id: user.id,
        exercise_id: libraryData.id,
        max_type: "max_theorique",
        weight_kg: theoretical1RM,
        recorded_at: new Date().toISOString(),
        notes: `Calculé depuis: ${exercise.charge} x ${exercise.reps} reps @ RPE ${rpeValue}`,
      });

      if (insertError) {
        toast({ title: "Max non enregistré", description: "Autorisation refusée.", variant: "destructive" });
      } else {
        toast({
          title: isNewRecord ? "Nouveau record !" : "Max enregistré",
          description: `${theoretical1RM} kg sur ${exercise.exercice}${!isNewRecord ? ` (précédent: ${latestMax.weight_kg} kg)` : ""}`,
        });
      }
    } catch (error) {
      console.error("Erreur lors de l'enregistrement du max théorique:", error);
    }
  };

  const handleCelebrationComplete = () => {
    setShowCelebration(false);
    toast({ title: "Enregistré !", description: "Ton retour a été sauvegardé" });
    setTimeout(() => {
      if (weekId && sessionId) {
        navigate(`/sportif/seance/${weekId}/${sessionId}`);
      } else if (sessionId) {
        navigate(`/sportif/seance/${sessionId}`);
      } else {
        navigate("/sportif/seances");
      }
    }, 300);
  };

  const handleCancelFeedback = () => {
    setDialogOpen(false);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p className="text-muted-foreground">Chargement...</p>
      </div>
    );
  }

  const handleBack = () => {
    if (weekId && sessionId) {
      navigate(`/sportif/seance/${weekId}/${sessionId}`);
    } else {
      navigate("/sportif/seances");
    }
  };

  if (!exercise) {
    return (
      <div className="min-h-screen p-4">
        <p className="text-center text-muted-foreground mt-8">Exercice introuvable</p>
      </div>
    );
  }

  const seriesData = getSeriesData();

  // Commentaire par série : live (mode guidé) ou reparsé depuis sportif_comment agrégé
  const parsedSportifComments: Record<number, string> = (() => {
    const map: Record<number, string> = {};
    const raw = (exercise as any)?.sportif_comment;
    if (typeof raw === "string") {
      raw.split("\n").forEach((line: string) => {
        const m = line.match(/^-\s*Série\s*(\d+)\s*:\s*(.*)$/i);
        if (m) { const c = m[2].trim(); if (c && c.toLowerCase() !== "pas de commentaire") map[parseInt(m[1]) - 1] = c; }
      });
    }
    return map;
  })();
  const getSerieComment = (idx: number) => serieComments[idx] || parsedSportifComments[idx] || "";
  const allSeriesValidated = serieValidations.length > 0 && serieValidations.every(s => s.validated);

  // Toutes les séries ont-elles les mêmes consignes ? (pour simplifier l'affichage)
  const normVal = (v: unknown) => (v ?? "").toString().trim();
  const seriesAllSame = seriesData.length > 1 && seriesData.every((s) => {
    const f = seriesData[0];
    return (
      normVal(s.reps) === normVal(f.reps) &&
      normVal(s.charge) === normVal(f.charge) &&
      normVal(s.rpe) === normVal(f.rpe) &&
      normVal(s.tempo) === normVal(f.tempo) &&
      normVal(s.recuperation || exercise?.recuperation) === normVal(f.recuperation || exercise?.recuperation) &&
      normVal(s.commentaire) === normVal(f.commentaire)
    );
  });
  const useSimplified = false; // toujours la vue détaillée (cases par série)

  return (
    <div className="min-h-screen bg-background">
      {sessionId && <FloatingSessionTimer sessionId={sessionId} />}
      <UniversalTimer ref={timerRef} hideTrigger consigne={(() => {
        if (!isEmomRecovery) return null;
        const r: any = seriesData[0] || {};
        const eReps = (r.reps || exercise?.reps || "").toString().trim();
        const eCharge = (r.charge || exercise?.charge || "").toString().trim();
        const eTempo = (r.tempo || exercise?.tempo || "").toString().trim();
        const eRpe = (r.rpe || exercise?.rpe) ? Number(r.rpe || exercise?.rpe) : null;
        const repsLabel = unitLabel(unitModeOf(exercise));
        const repsDisplay = exercise?.is_duration ? formatDurationSec(eReps) : `${eReps}${(exercise as any)?.is_distance ? " m" : (exercise as any)?.is_calories ? " kcal" : ""}`;
        const chargeNumeric = /^\d+(\.\d+)?$/.test(eCharge);
        const eRpeCol = eRpe == null ? null : rpeColorFor(eRpe);
        if (!eReps && !eCharge && !eTempo && eRpe == null) return null;
        return (
          <div className="rounded-xl border border-white/15 bg-white/5 p-2 space-y-1.5">
            <p className="text-[10px] uppercase tracking-wide text-white/50 font-semibold">À faire à chaque tour</p>
            <div className="flex flex-wrap items-center gap-1.5">
              {eReps && <span className="text-sm font-bold text-white px-2 py-0.5 rounded-md bg-white/10">{repsLabel} : {repsDisplay}</span>}
              {eCharge && <span className="text-sm font-bold text-white px-2 py-0.5 rounded-md bg-white/10">{eCharge}{chargeNumeric ? " kg" : ""}</span>}
              {eTempo && <span className="text-sm font-bold text-purple-300 px-2 py-0.5 rounded-md bg-white/10">Tempo {eTempo}</span>}
              {eRpe != null && <span className="text-sm font-extrabold px-2 py-0.5 rounded-md" style={{ color: eRpeCol!, background: `${eRpeCol}22` }}>{rpeWord(eRpe)} · RPE {eRpe}</span>}
            </div>
          </div>
        );
      })()} onRpe={(rpe, round) => validateSerieFromTimer(round - 1, rpe)} />

      {guidedOpen && <GuidedOverlay steps={guidedSteps} onClose={() => setGuidedOpen(false)} onFinish={afterGuided} />}

      {/* Note du coach — post-it flottant à l'ouverture, glisser pour fermer (Option 5) */}
      <AnimatePresence>
        {exercise?.commentaire && coachNoteOpen && (
          <motion.div
            key="coach-note-postit"
            drag="x"
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.6}
            onDragEnd={(_, info) => { if (Math.abs(info.offset.x) > 90) setCoachNoteOpen(false); }}
            initial={{ opacity: 0, y: -20, rotate: -2, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, rotate: -1.2, scale: 1 }}
            exit={{ opacity: 0, y: -14, scale: 0.94 }}
            transition={{ type: "spring", stiffness: 420, damping: 26 }}
            className="fixed left-3 right-3 top-[38%] z-[70] rounded-2xl px-4 py-3 shadow-2xl cursor-grab active:cursor-grabbing"
            style={{ background: "linear-gradient(135deg, #f7e59a, #ecd06a)", color: "#3a2f10" }}
          >
            <div className="flex items-center gap-2 mb-1">
              <span className="text-base leading-none">📝</span>
              <span className="text-xs font-extrabold uppercase tracking-wide" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>Note du coach</span>
              <button
                type="button"
                onClick={() => setCoachNoteOpen(false)}
                aria-label="Fermer"
                className="ml-auto h-6 w-6 rounded-full flex items-center justify-center hover:bg-black/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-sm leading-relaxed whitespace-pre-wrap font-medium">{exercise.commentaire}</p>
            <p className="text-[10px] text-black/45 text-center mt-1.5">glisse pour fermer →</p>
          </motion.div>
        )}
      </AnimatePresence>
      <CelebrationOverlay
        show={showCelebration}
        message={exercise?.exercice || ""}
        onComplete={handleCelebrationComplete}
        type="exercise"
      />

      {/* Mini-pastille de récup : visible quand le chrono tourne mais l'overlay est réduit.
          Permet de revoir/rouvrir le chrono de récupération. */}
      {isTimerRunning && !showTimerOverlay && (
        <button
          type="button"
          onClick={() => setShowTimerOverlay(true)}
          className="fixed left-3 right-3 sm:left-auto sm:right-4 sm:w-64 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-[70] rounded-2xl border shadow-lg flex items-center gap-3 px-4 py-3"
          style={{ background: 'rgba(20,20,20,0.96)', backdropFilter: 'blur(8px)', borderColor: 'rgba(201,148,74,0.5)' }}
          aria-label="Rouvrir le chrono de récupération"
        >
          <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: '#c9944a' }}>⏱ Récup</span>
          <span className="font-mono font-black tabular-nums text-2xl leading-none text-white ml-auto">
            {`${Math.floor(timeRemaining / 60)}:${String(timeRemaining % 60).padStart(2, "0")}`}
          </span>
        </button>
      )}

      {/* Timer Overlay */}
      <TimerOverlay
        show={showTimerOverlay}
        onClose={() => setShowTimerOverlay(false)}
        timeRemaining={timeRemaining}
        isRunning={isTimerRunning}
        onStart={startTimer}
        onPause={pauseTimer}
        onReset={resetTimer}
        title="Récupération"
      />

      <ExerciseFeedbackDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onValidate={handleValidateFeedback}
        onCancel={handleCancelFeedback}
        exerciseName={exercise?.exercice}
        exerciseType="renfo"
        isRpeRequired={!allSeriesValidated}
        defaultRpe={computedAvgRpe}
        defaultComment={guidedComment}
      />

      <SendVideoDialog
        open={showVideoDialog}
        onOpenChange={setShowVideoDialog}
        coachId={coachId}
        coachName={coachName}
        exerciseName={exercise?.exercice}
      />

      {/* RPE Dialog for serie validation — compact redesign */}
      <Dialog open={rpeDialogOpen} onOpenChange={setRpeDialogOpen}>
        <DialogContent className="sm:max-w-[320px]">
          <DialogHeader className="pb-1">
            <DialogTitle className="text-base">
              Série {rpeDialogSerieIndex !== null ? rpeDialogSerieIndex + 1 : ""} terminée
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">

            {/* ── Charge requise (fourchette ou ??) ── */}
            {isChargeRequired && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-orange-600 uppercase tracking-wide">⚖️ Charge *</span>
                  {chargeRangeOptions && (
                    <span className="text-[11px] text-muted-foreground">({chargeRangeOptions[0]}–{chargeRangeOptions[1]} kg)</span>
                  )}
                </div>
                {chargeRangeOptions && (
                  <div className="flex gap-1.5">
                    {chargeRangeOptions.map((val) => (
                      <button key={val} type="button" onClick={() => setRpeActualCharge(val)}
                        className={`flex-1 h-9 rounded-lg border text-sm font-bold transition-colors ${rpeActualCharge === val ? "border-orange-400 bg-orange-400/20 text-orange-700" : "border-border bg-secondary"}`}>
                        {val} kg
                      </button>
                    ))}
                    <button type="button" onClick={() => setRpeActualCharge(chargeRangeOptions.includes(rpeActualCharge) ? "" : rpeActualCharge)}
                      className={`px-2.5 h-9 rounded-lg border text-xs transition-colors ${rpeActualCharge !== "" && !chargeRangeOptions.includes(rpeActualCharge) ? "border-orange-400 bg-orange-400/20 text-orange-700" : "border-border bg-secondary text-muted-foreground"}`}>
                      Autre
                    </button>
                  </div>
                )}
                {(!chargeRangeOptions || !chargeRangeOptions.includes(rpeActualCharge)) && (
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => { const c = parseFloat(rpeActualCharge)||0; const s = c>=40?5:2.5; setRpeActualCharge(String(Math.max(0,Math.round((c-s)*4)/4))); }}
                      className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">−</button>
                    <div className="relative flex-1">
                      <Input type="number" inputMode="decimal" value={rpeActualCharge}
                        onChange={(e) => setRpeActualCharge(e.target.value)}
                        placeholder={suggestedCharge || chargeRangeOptions?.[0] || "ex: 60"}
                        className="h-9 text-center font-bold pr-6 text-sm" />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">kg</span>
                    </div>
                    <button type="button" onClick={() => { const c = parseFloat(rpeActualCharge)||0; const s = c>=40?5:2.5; setRpeActualCharge(String(Math.round((c+s)*4)/4)); }}
                      className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">+</button>
                  </div>
                )}
                {suggestedCharge && rpeActualCharge !== suggestedCharge && (
                  <button type="button" onClick={() => setRpeActualCharge(suggestedCharge!)} className="text-[11px] text-primary underline">
                    ← {suggestedCharge} kg (série préc.)
                  </button>
                )}
              </div>
            )}

            {/* ── Reps requises (fourchette) ── */}
            {isRepsRequired && repsRangeOptions && (
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-blue-600 uppercase tracking-wide">Reps * ({repsRangeOptions[0]}–{repsRangeOptions[1]})</span>
                <div className="flex gap-1.5">
                  {repsRangeOptions.map((val) => (
                    <button key={val} type="button" onClick={() => setRpeActualReps(val)}
                      className={`flex-1 h-9 rounded-lg border text-sm font-bold transition-colors ${rpeActualReps === val ? "border-blue-400 bg-blue-400/20 text-blue-700" : "border-border bg-secondary"}`}>
                      {val}
                    </button>
                  ))}
                  <button type="button" onClick={() => setRpeActualReps(repsRangeOptions.includes(rpeActualReps) ? "" : rpeActualReps)}
                    className={`px-2.5 h-9 rounded-lg border text-xs transition-colors ${rpeActualReps !== "" && !repsRangeOptions.includes(rpeActualReps) ? "border-blue-400 bg-blue-400/20 text-blue-700" : "border-border bg-secondary text-muted-foreground"}`}>
                    Autre
                  </button>
                </div>
                {(!repsRangeOptions.includes(rpeActualReps)) && (
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => { const c=parseInt(rpeActualReps)||0; if(c>0) setRpeActualReps(String(c-1)); }}
                      className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">−</button>
                    <Input type="number" inputMode="numeric" value={rpeActualReps}
                      onChange={(e) => setRpeActualReps(e.target.value)}
                      placeholder={repsRangeOptions[0]} className="h-9 text-center font-bold text-sm" />
                    <button type="button" onClick={() => setRpeActualReps(String((parseInt(rpeActualReps)||0)+1))}
                      className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">+</button>
                  </div>
                )}
              </div>
            )}

            {/* ── RPE — grand chiffre + boutons 1-10, pas de slider ── */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold uppercase tracking-wide">RPE *</span>
                <RPEExplanationDialog />
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-3xl font-black w-9 text-center tabular-nums shrink-0 ${
                  Number(rpeInputValue) <= 3 ? "text-green-500" :
                  Number(rpeInputValue) <= 6 ? "text-yellow-500" :
                  Number(rpeInputValue) <= 8 ? "text-orange-500" : "text-red-500"
                }`}>{rpeInputValue || "–"}</span>
                <div className="flex flex-1 gap-1">
                  {[1,2,3,4,5,6,7,8,9,10].map((v) => (
                    <button key={v} type="button" onClick={() => setRpeInputValue(String(v))}
                      className={`flex-1 h-9 rounded text-xs font-bold border transition-colors ${
                        Number(rpeInputValue) === v
                          ? (v<=3?"border-green-400 bg-green-400/20 text-green-700":v<=6?"border-yellow-400 bg-yellow-400/20 text-yellow-700":v<=8?"border-orange-400 bg-orange-400/20 text-orange-700":"border-red-400 bg-red-400/20 text-red-700")
                          : "border-border bg-secondary"
                      }`}>{v}</button>
                  ))}
                </div>
              </div>
            </div>

            {/* ── As-tu fait ce qui était prévu ? — clair et explicite ── */}
            {(() => {
              const currentSerie = rpeDialogSerieIndex !== null ? seriesData[rpeDialogSerieIndex] : null;
              const prescribedReps = currentSerie?.reps || exercise?.reps;
              const prescribedCharge = currentSerie?.charge || exercise?.charge;
              if ((!prescribedReps || isRepsRequired) && (!prescribedCharge || isChargeRequired)) return null;
              const repsLabel = unitLabel(unitModeOf(exercise));
              const repsUnit = (exercise as any)?.is_distance ? " m" : (exercise as any)?.is_calories ? " kcal" : "";
              // moins / plus déduit en direct de ce qui est saisi (pour la couleur du rappel)
              const aR = parseFloat(rpeActualReps), pR = parseFloat(String(prescribedReps));
              const aC = parseFloat(rpeActualCharge), pC = parseFloat(String(prescribedCharge));
              const isLess = (!isNaN(aR) && !isNaN(pR) && aR < pR) || (!isNaN(aC) && !isNaN(pC) && aC < pC);
              const isMore = (!isNaN(aR) && !isNaN(pR) && aR > pR) || (!isNaN(aC) && !isNaN(pC) && aC > pC);
              return (
                <div className="border-t pt-3 space-y-2.5">
                  {/* Rappel du prévu */}
                  <div className="flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
                    <span>Prévu :</span>
                    {prescribedReps && !isRepsRequired && <span className="font-semibold text-foreground">{prescribedReps}{repsUnit || " reps"}</span>}
                    {prescribedCharge && !isChargeRequired && <span className="font-semibold text-foreground">· {prescribedCharge}{/^\d+(\.\d+)?$/.test(String(prescribedCharge)) ? " kg" : ""}</span>}
                  </div>

                  {/* Un seul bouton : par défaut « comme prévu », un tap pour préciser le réel */}
                  {!reportActual ? (
                    <button type="button"
                      onClick={() => { setReportActual(true); if (!rpeActualReps && prescribedReps && !isRepsRequired) setRpeActualReps(String(prescribedReps)); if (!rpeActualCharge && prescribedCharge && !isChargeRequired && /^\d+(\.\d+)?$/.test(String(prescribedCharge))) setRpeActualCharge(String(prescribedCharge)); }}
                      className="w-full h-11 rounded-xl border border-primary/40 bg-primary/[0.06] text-foreground/90 text-sm font-semibold flex items-center justify-center gap-2 active:scale-[0.99] transition-all">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-primary"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                      Je n'ai pas fait exactement ça
                    </button>
                  ) : (
                    <div className="space-y-2 rounded-xl bg-muted/40 p-2.5">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] font-semibold" style={{ color: isLess ? "#f97316" : isMore ? "#c9944a" : undefined }}>
                          {isLess ? "⬇️ Tu as fait moins" : isMore ? "💪 Tu as fait plus !" : "Ce que tu as réellement fait"}
                        </p>
                        <button type="button" onClick={() => { setReportActual(false); setRpeActualReps(""); setRpeActualCharge(""); }}
                          className="text-[11px] text-muted-foreground underline underline-offset-2">Annuler</button>
                      </div>
                      {prescribedReps && !isRepsRequired && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium shrink-0">{repsLabel} réalisé{repsUnit ? "e" : "es"}</span>
                          <div className="flex items-center gap-1.5">
                            <button type="button" onClick={() => { const c=parseFloat(rpeActualReps)||parseFloat(prescribedReps)||0; if(c>0) setRpeActualReps(String(c-1)); }}
                              className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">−</button>
                            <Input type="number" inputMode="numeric" value={rpeActualReps}
                              onChange={(e) => setRpeActualReps(e.target.value)}
                              placeholder={prescribedReps} className="h-9 w-16 text-center font-bold text-sm" />
                            <button type="button" onClick={() => { const c=parseFloat(rpeActualReps)||parseFloat(prescribedReps)||0; setRpeActualReps(String(c+1)); }}
                              className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">+</button>
                          </div>
                        </div>
                      )}
                      {prescribedCharge && !isChargeRequired && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium shrink-0">Charge (kg)</span>
                          <div className="flex items-center gap-1.5">
                            <button type="button" onClick={() => { const c=parseFloat(rpeActualCharge)||parseFloat(prescribedCharge)||0; const s=c>=40?5:2.5; if(c>0) setRpeActualCharge(String(Math.max(0,Math.round((c-s)*4)/4))); }}
                              className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">−</button>
                            <Input type="number" inputMode="decimal" value={rpeActualCharge}
                              onChange={(e) => setRpeActualCharge(e.target.value)}
                              placeholder={prescribedCharge} className="h-9 w-16 text-center font-bold text-sm" />
                            <button type="button" onClick={() => { const c=parseFloat(rpeActualCharge)||parseFloat(prescribedCharge)||0; const s=c>=40?5:2.5; setRpeActualCharge(String(Math.round((c+s)*4)/4)); }}
                              className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">+</button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
          <DialogFooter className="mt-3">
            <Button onClick={handleRpeSubmit} className="w-full">
              Valider
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="p-3 sm:p-4 space-y-3 sm:space-y-4">
        {/* En-tête exercice */}
        <div className="flex items-center gap-2 sm:gap-3 mb-3 sm:mb-4">
          <Button variant="ghost" size="icon" onClick={handleBack} className="h-8 w-8 sm:h-10 sm:w-10 shrink-0">
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="flex-1 text-left group"
            title="Voir l'historique de cet exercice"
          >
            <h1 className="text-xl sm:text-2xl font-bold uppercase inline-flex items-center gap-2 group-hover:text-primary transition-colors">
              <span>{exercise.exercice}</span>
              <BarChart3 className="h-4 w-4 opacity-50 group-hover:opacity-100" />
            </h1>
          </button>
          <ExerciseRPEHistoryChart
            exerciseName={exercise.exercice}
            open={historyOpen}
            onOpenChange={setHistoryOpen}
            hideTrigger
          />
          {(muscles.principal || muscles.secondary.length > 0) && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setMusclesOpen(true)}
              className="h-9 w-9 shrink-0 text-primary"
              title="Voir les muscles sollicités"
            >
              <PersonStanding className="h-6 w-6" />
            </Button>
          )}
        </div>

        {/* Vidéo de démonstration — mise en avant (lecture dans l'app) */}
        {videoUrl && (
          <ExerciseVideoDialog
            url={videoUrl}
            title={exercise?.exercice}
            className="w-full flex items-center gap-3 rounded-xl border-2 border-primary/50 bg-primary/10 px-4 py-3 active:scale-[0.99] transition-transform text-left"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-foreground shrink-0">
              <Play className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-primary leading-tight">Vidéo dispo — regarder la démo</p>
              <p className="text-[11px] text-muted-foreground leading-tight">Comment bien faire le mouvement</p>
            </div>
          </ExerciseVideoDialog>
        )}

        {/* Dialog : muscles sollicités sur la silhouette */}
        <Dialog open={musclesOpen} onOpenChange={setMusclesOpen}>
          <DialogContent className="max-w-lg w-[96vw] max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Muscles sollicités — {exercise.exercice}</DialogTitle>
            </DialogHeader>
            <MuscleBodyView principal={muscles.principal} secondary={muscles.secondary} />
          </DialogContent>
        </Dialog>

        {/* EMOM / Tabata buttons */}
        {isEmomRecovery && (
          <Card className="border-2 border-primary/30 bg-primary/5">
            <CardContent className="p-3 sm:p-4">
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Timer className="h-5 w-5 sm:h-6 sm:w-6 text-primary" />
                  <Label className="text-sm sm:text-base font-semibold">Mode EMOM</Label>
                </div>
                <p className="text-sm text-muted-foreground">
                  {exercise.series} tour{parseInt(exercise.series) > 1 ? 's' : ''} × 1 minute
                </p>
                <Button onClick={handleLaunchEmom} className="w-full h-11">
                  <Timer className="h-4 w-4 mr-2" />
                  Lancer l'EMOM
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {exercise.recuperation && !isEmomRecovery && isDurationMode && (
          <Card className="border-2 border-green-500/30 bg-green-500/5">
            <CardContent className="p-3 sm:p-4">
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Timer className="h-5 w-5 sm:h-6 sm:w-6 text-green-600" />
                  <Label className="text-sm sm:text-base font-semibold">{exercise.per_side ? "Mode Tabata · par côté" : "Mode Tabata"}</Label>
                </div>
                <p className="text-sm text-muted-foreground">
                  {exercise.per_side
                    ? `${exercise.series} tour${parseInt(exercise.series) > 1 ? 's' : ''} × ${exercise.reps}s côté 1 → pause → ${exercise.reps}s côté 2 / ${exercise.recuperation} récup`
                    : `${exercise.series} tour${parseInt(exercise.series) > 1 ? 's' : ''} × ${exercise.reps}s travail / ${exercise.recuperation} repos`}
                </p>
                <Button onClick={handleLaunchTabata} className="w-full h-11 bg-green-600 hover:bg-green-700">
                  <Timer className="h-4 w-4 mr-2" />
                  {exercise.per_side ? "Lancer le Tabata par côté" : "Lancer le Tabata"}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Récupération "0s" = enchaîné */}
        {exercise.recuperation === "0s" && (
          <Card className="border-2 border-amber-500/30 bg-amber-500/10">
            <CardContent className="p-3 sm:p-4">
              <div className="flex items-center gap-2">
                <span className="text-xl">⚡</span>
                <Label className="text-sm sm:text-base font-semibold text-amber-600">Exercice enchaîné</Label>
              </div>
              <p className="text-sm text-muted-foreground mt-2">
                Pas de récupération — passez directement à la série suivante
              </p>
            </CardContent>
          </Card>
        )}

        {/* Mode guidé déplacé au niveau de la séance (bouton « Démarrer la séance guidée »). */}

        {/* Séries — tableau interactif avec bouton valider */}
        {seriesData.length > 0 && (
          <Card className="border-2 border-primary/30">
            <CardContent className="p-3 sm:p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="h-9 w-9 rounded-full bg-primary/15 flex items-center justify-center shrink-0">
                    <Repeat className="h-5 w-5 text-primary" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm sm:text-base font-semibold leading-tight">Séries</p>
                    <p className="text-xs text-muted-foreground leading-tight">
                      {completedSets === seriesData.length
                        ? "Toutes les séries validées 💪"
                        : `${completedSets} sur ${seriesData.length} validée${completedSets > 1 ? "s" : ""}`}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <TempoExplanationDialog />
                  <RPEExplanationDialog />
                  {completedSets > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSeriesCollapsed(!seriesCollapsed)}
                      className="h-7 px-2"
                    >
                      {seriesCollapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
                    </Button>
                  )}
                </div>
              </div>
              {/* Barre de progression */}
              <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden mb-4">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${seriesData.length ? (completedSets / seriesData.length) * 100 : 0}%` }}
                />
              </div>

              {/* ── Vue simplifiée : séries identiques ── */}
              {!seriesCollapsed && useSimplified && (() => {
                const f = seriesData[0];
                const repsLabel = unitLabel(unitModeOf(exercise));
                const sr = (f.reps ?? "").trim();
                const isRepsRange = /^\d+\s*-\s*\d+$/.test(sr);
                const repsDisplay = exercise.is_duration ? formatDurationSec(sr) : `${sr}${(exercise as any).is_distance ? " m" : (exercise as any).is_calories ? " kcal" : ""}`;
                const sc = (f.charge ?? "").trim();
                const chargeNeedsInput = sc === "??" || /^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/.test(sc);
                const chargeIsRange = /^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/.test(sc);
                const chargeNumeric = /^\d+(\.\d+)?$/.test(sc);
                return (
                  <div className="space-y-3">
                    {/* Consigne mise en avant : Séries · Reps · Charge */}
                    <div className="rounded-2xl border-2 border-primary/30 bg-primary/5 p-4">
                      <div className="grid grid-cols-3 divide-x divide-border/50 text-center">
                        <div className="px-1">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">Séries</p>
                          <p className="text-2xl font-extrabold leading-none">{seriesData.length}</p>
                        </div>
                        <div className="px-1">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">{repsLabel}{exercise.per_side ? " /côté" : ""}</p>
                          <p className={`text-2xl font-extrabold leading-none ${isRepsRange ? "text-blue-500" : "text-foreground"}`}>{sr ? repsDisplay : "—"}</p>
                        </div>
                        <div className="px-1">
                          <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">Charge</p>
                          <p className={`text-2xl font-extrabold leading-none ${chargeNeedsInput ? "text-orange-500" : "text-foreground"}`}>
                            {sc ? (chargeNeedsInput ? (chargeIsRange ? sc : "?") : `${sc}${chargeNumeric ? "" : ""}`) : "—"}
                            {sc && chargeNumeric && <span className="text-sm font-bold"> kg</span>}
                          </p>
                        </div>
                      </div>
                      {(f.rpe || f.tempo || (f.recuperation || exercise.recuperation)) && (
                        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 mt-3 pt-3 border-t border-border/50 text-xs text-muted-foreground">
                          {f.rpe && <span>RPE prévu <b className="text-yellow-600">{f.rpe}/10</b></span>}
                          {f.tempo && <span>Tempo <b className="text-purple-500">{f.tempo}</b></span>}
                          {(f.recuperation || exercise.recuperation) && <span>Récup <b className="text-foreground">{f.recuperation || exercise.recuperation}</b></span>}
                        </div>
                      )}
                      {f.commentaire && (
                        <p className="text-muted-foreground italic text-xs whitespace-pre-wrap break-words mt-2 text-center">"{f.commentaire}"</p>
                      )}
                    </div>

                    {/* Validation individuelle : une pastille par série */}
                    <div className="grid grid-cols-2 gap-2">
                      {seriesData.map((_, idx) => {
                        const validation = serieValidations[idx];
                        const isValidated = validation?.validated;
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => { if (!isValidated) handleValidateSerie(idx); }}
                            disabled={isValidated}
                            className={`flex items-center justify-between gap-2 rounded-xl border p-3 text-left transition-all ${
                              isValidated ? "bg-green-500/10 border-green-500/40" : "bg-muted/40 border-border active:bg-muted"
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <div className={`h-8 w-8 rounded-full flex items-center justify-center font-bold text-sm shrink-0 ${isValidated ? "bg-green-600 text-white" : "bg-primary/20 text-primary"}`}>
                                {isValidated ? <Check className="h-4 w-4" /> : idx + 1}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold leading-tight">Série {idx + 1}</p>
                                {isValidated && validation.rpe !== null && (
                                  <p className="text-[10px] text-green-600 leading-tight">RPE {validation.rpe}/10</p>
                                )}
                              </div>
                            </div>
                            {!isValidated && (
                              <span className="flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground shrink-0">
                                <Check className="h-3.5 w-3.5" /> OK
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <button type="button" onClick={() => setForceDetail(true)} className="w-full text-center text-xs text-muted-foreground underline underline-offset-2 py-1">
                      Afficher chaque série en détail
                    </button>
                  </div>
                );
              })()}

              {/* EMOM : consigne du round (reps / charge / tempo / intensité) — visible avant validation */}
              {!seriesCollapsed && isEmomRecovery && (() => {
                const r = seriesData[0] || {};
                const eReps = (r.reps || exercise.reps || "").toString().trim();
                const eCharge = (r.charge || exercise.charge || "").toString().trim();
                const eTempo = (r.tempo || exercise.tempo || "").toString().trim();
                const eRpe = (r.rpe || exercise.rpe) ? Number(r.rpe || exercise.rpe) : null;
                const repsLabel = unitLabel(unitModeOf(exercise));
                const repsDisplay = exercise.is_duration ? formatDurationSec(eReps) : `${eReps}${(exercise as any).is_distance ? " m" : (exercise as any).is_calories ? " kcal" : ""}`;
                const chargeNumeric = /^\d+(\.\d+)?$/.test(eCharge);
                const eRpeCol = eRpe == null ? null : rpeColorFor(eRpe);
                const eReserve = eRpe == null ? null : rpeReserve(eRpe);
                if (!eReps && !eCharge && !eTempo && eRpe == null) return null;
                return (
                  <div className="mb-2 rounded-xl border border-border bg-muted/30 p-3 space-y-2">
                    {eRpe != null && (
                      <div className="flex items-baseline gap-2 flex-wrap rounded-lg px-2.5 py-1.5" style={{ backgroundColor: `${eRpeCol}1f`, boxShadow: `inset 3px 0 0 ${eRpeCol}` }}>
                        <span className="text-base font-extrabold leading-none" style={{ color: eRpeCol!, fontFamily: "'Sora', system-ui, sans-serif" }}>{rpeWord(eRpe)}</span>
                        <span className="text-[11px] font-bold" style={{ color: eRpeCol! }}>RPE {eRpe}</span>
                        {unitModeOf(exercise) === "reps" && (eReserve != null || eRpe === 6) && (
                          <span className="text-[11px] text-foreground/70">
                            {eReserve != null ? (eReserve === 0 ? "· jusqu'à l'échec" : `· ${eReserve} rep${eReserve > 1 ? "s" : ""} en réserve`) : "· encore 4–5 reps possibles"}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="grid grid-cols-3 gap-1 [&>div]:px-2 [&>div]:py-1 [&>div]:rounded-md [&>div]:border [&>div]:border-border/70 [&>div]:bg-card/40 [&>div]:text-center">
                      {eReps && <StatBlock label={repsLabel} value={repsDisplay} />}
                      {eCharge && <StatBlock label="Charge" value={`${eCharge}${chargeNumeric ? " kg" : ""}`} />}
                      {eTempo && <StatBlock label="Tempo" value={eTempo} className="text-purple-500" />}
                    </div>
                  </div>
                );
              })()}

              {/* EMOM : une seule validation globale (fatigue totale) au lieu de N séries */}
              {!seriesCollapsed && isEmomRecovery && (
                <button
                  type="button"
                  onClick={() => { if (!allSeriesValidated) handleValidateSerie(0); }}
                  disabled={allSeriesValidated}
                  className={`w-full flex items-center justify-between gap-2 rounded-xl border-2 p-4 text-left transition-all ${
                    allSeriesValidated ? "bg-green-500/10 border-green-500/40" : "bg-muted/40 border-primary/40 active:bg-muted"
                  }`}
                >
                  <div>
                    <p className="font-bold text-base">{allSeriesValidated ? "EMOM validé" : "Valider l'EMOM"}</p>
                    <p className="text-xs text-muted-foreground">
                      {seriesData.length} min · fatigue globale
                      {(seriesData[0]?.rpe || exercise.rpe) && <> · RPE demandé <span className="font-semibold text-yellow-600">{seriesData[0]?.rpe || exercise.rpe}</span></>}
                    </p>
                  </div>
                  <span className={`flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-semibold shrink-0 ${allSeriesValidated ? "bg-green-600 text-white" : "bg-primary text-primary-foreground"}`}>
                    {allSeriesValidated ? <>Ton RPE {serieValidations[0]?.rpe ?? "-"}</> : <><Check className="h-4 w-4" /> OK</>}
                  </span>
                </button>
              )}

              {/* ── Récapitulatif : exercice entièrement validé ── */}
              {!seriesCollapsed && !isEmomRecovery && allSeriesValidated && !editMode && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <p className="text-sm font-bold text-green-600" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>Exercice terminé ✓</p>
                    <button onClick={() => setEditMode(true)} className="text-xs font-semibold text-primary underline underline-offset-2">Modifier</button>
                  </div>
                  {seriesData.map((serie, idx) => {
                    const v = serieValidations[idx];
                    const rpe = v?.rpe ?? null;
                    const col = rpe == null ? "#9a968d" : rpe < 5 ? "#22c55e" : rpe <= 6 ? "#eab308" : rpe <= 8 ? "#f97316" : "#ef4444";
                    const reps = v?.actual_reps || serie.reps;
                    const charge = v?.actual_charge || serie.charge;
                    const chargeChanged = v?.actual_charge && String(v.actual_charge) !== (serie.charge ?? "").trim();
                    const sComment = getSerieComment(idx);
                    return (
                      <div key={idx} className="space-y-1">
                      <div className="flex items-center gap-3 rounded-xl border border-border/70 bg-card/40 px-3 py-2.5">
                        <div className="h-7 w-7 rounded-full bg-green-600 text-white flex items-center justify-center font-bold text-xs shrink-0">{idx + 1}</div>
                        <div className="flex-1 min-w-0 text-[13px]">
                          <span className="font-bold">{exercise.is_duration ? formatDurationSec(String(reps)) : reps}{exercise.is_duration ? "" : (exercise as any).is_distance ? " m" : (exercise as any).is_calories ? " kcal" : " reps"}</span>
                          {charge && <span className="text-muted-foreground"> · {charge}{/^\d+(\.\d+)?$/.test(String(charge)) ? " kg" : ""}{chargeChanged ? " (modifié)" : ""}</span>}
                        </div>
                        {(() => {
                          const asked = serie.rpe || exercise.rpe;
                          return (
                            <div className="shrink-0 flex items-center gap-3">
                              {asked && (
                                <div className="text-right">
                                  <p className="text-[9px] uppercase tracking-wide text-muted-foreground leading-none">Demandé</p>
                                  <p className="text-sm font-bold text-yellow-600 leading-tight" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>{asked}</p>
                                </div>
                              )}
                              {rpe != null && (
                                <div className="text-right">
                                  <p className="text-[9px] uppercase tracking-wide text-muted-foreground leading-none">Ton RPE {rpe}</p>
                                  <p className="text-sm font-extrabold leading-tight" style={{ color: col, fontFamily: "'Sora', system-ui, sans-serif" }}>{rpeWord(rpe)}</p>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                      {sComment && <p className="text-[11px] italic text-primary px-1 whitespace-pre-line break-words">📝 Toi : {sComment}</p>}
                      </div>
                    );
                  })}
                </div>
              )}

              {!seriesCollapsed && !useSimplified && !isEmomRecovery && (!allSeriesValidated || editMode) && (
                <div className="space-y-2">
                  {seriesData
                    .map((serie, idx) => ({ serie, idx }))
                    // Les séries validées descendent sous les séries encore à faire
                    .sort((a, b) => Number(!!serieValidations[a.idx]?.validated) - Number(!!serieValidations[b.idx]?.validated))
                    .map(({ serie, idx }) => {
                    const validation = serieValidations[idx];
                    const isValidated = validation?.validated;

                    const sr = (serie.reps ?? "").trim();
                    const isRepsRange = /^\d+\s*-\s*\d+$/.test(sr);
                    const repsLabel = unitLabel(unitModeOf(exercise));
                    const repsDisplay = exercise.is_duration ? formatDurationSec(sr) : `${sr}${(exercise as any).is_distance ? " m" : (exercise as any).is_calories ? " kcal" : ""}`;

                    const sc = (serie.charge ?? "").trim();
                    const chargeNeedsInput = sc === "??" || /^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/.test(sc);
                    const chargeIsRange = /^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/.test(sc);
                    const chargeNumeric = /^\d+(\.\d+)?$/.test(sc);

                    // Halo dégradé léger autour de la case selon l'intensité du RPE (réalisé sinon prévu)
                    const rpeVal = (isValidated ? validation?.rpe : null) ?? ((serie.rpe || exercise.rpe) ? Number(serie.rpe || exercise.rpe) : null);
                    const rpeColor = rpeVal == null ? null
                      : rpeVal < 5 ? "#22c55e"
                      : rpeVal <= 6 ? "#eab308"
                      : rpeVal <= 8 ? "#f97316"
                      : "#ef4444";
                    const rpeGlow = rpeColor ? { boxShadow: `0 0 10px 1px ${rpeColor}66, 0 0 0 1px ${rpeColor}55` } : undefined;

                    // RPE demandé par le coach = intensité mise en avant dans la ligne
                    const demanded = (serie.rpe || exercise.rpe) ? Number(serie.rpe || exercise.rpe) : null;
                    const demandedColor = demanded == null ? null : rpeColorFor(demanded);
                    const demandedReserve = demanded == null ? null : rpeReserve(demanded);

                    return (
                      <motion.div
                        key={idx}
                        layout
                        transition={{ type: "spring", stiffness: 500, damping: 40, mass: 0.8 }}
                        className="space-y-1.5"
                      >
                      <div
                        style={rpeGlow}
                        onClick={() => handleValidateSerie(idx)}
                        className={`relative flex items-center gap-2 px-2.5 py-1.5 rounded-xl border-2 transition-all cursor-pointer active:scale-[0.99] ${isValidated ? "bg-green-500/12 border-green-500/50" : "bg-muted/40 border-border"}`}
                      >
                        {/* Numéro de série (conservé même validé) + coche verte */}
                        <div className="flex flex-col items-center shrink-0 w-7">
                          <div className={`relative h-7 w-7 rounded-full flex items-center justify-center font-bold text-xs ${isValidated ? "bg-green-600 text-white" : "bg-primary/20 text-primary"}`}>
                            {idx + 1}
                            {isValidated && (
                              <span className="absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full bg-green-500 border border-background flex items-center justify-center">
                                <Check className="h-2.5 w-2.5 text-white" strokeWidth={3} />
                              </span>
                            )}
                          </div>
                          <span className={`text-[9px] font-semibold uppercase tracking-wide ${isValidated ? "text-green-600" : "text-muted-foreground"}`}>{isValidated ? "Faite" : "Série"}</span>
                        </div>

                        {/* Métriques — l'intensité/RPE demandé domine la ligne */}
                        <div className="flex-1 min-w-0 space-y-1.5">
                        {/* Intensité demandée par le coach (échelle A musculation) */}
                        {demanded != null && (
                          <div
                            className="flex items-baseline gap-2 flex-wrap rounded-lg px-2.5 py-1.5"
                            style={{ backgroundColor: `${demandedColor}1f`, boxShadow: `inset 3px 0 0 ${demandedColor}` }}
                          >
                            <span className="text-base font-extrabold leading-none" style={{ color: demandedColor!, fontFamily: "'Sora', system-ui, sans-serif" }}>
                              {rpeWord(demanded)}
                            </span>
                            <span className="text-[11px] font-bold" style={{ color: demandedColor! }}>RPE {demanded}</span>
                            {unitModeOf(exercise) === "reps" && (demandedReserve != null || demanded === 6) && (
                              <span className="text-[11px] text-foreground/70">
                                {demandedReserve != null
                                  ? (demandedReserve === 0 ? "· jusqu'à l'échec" : `· ${demandedReserve} rep${demandedReserve > 1 ? "s" : ""} en réserve`)
                                  : "· encore 4–5 reps possibles"}
                              </span>
                            )}
                          </div>
                        )}
                        <div className="grid grid-cols-2 gap-1 [&>div]:px-2 [&>div]:py-0.5 [&>div]:rounded-md [&>div]:border [&>div]:border-border/70 [&>div]:bg-card/40">
                          {sr && (
                            <StatBlock
                              label={`${repsLabel}${exercise.per_side ? " /côté" : ""}`}
                              value={isValidated && validation?.actual_reps ? `${validation.actual_reps}${exercise.is_duration ? "" : (exercise as any).is_distance ? " m" : (exercise as any).is_calories ? " kcal" : " reps"}` : (isRepsRange ? repsDisplay + " reps" : repsDisplay)}
                              className={isValidated && validation?.actual_reps ? "text-green-600" : isRepsRange ? "text-blue-600" : "text-foreground"}
                            />
                          )}

                          {sc && (
                            <StatBlock
                              label="Charge"
                              value={
                                isValidated && validation?.actual_charge
                                  ? `${validation.actual_charge}${/^\d+(\.\d+)?$/.test(String(validation.actual_charge)) ? " kg" : ""}`
                                  : chargeNeedsInput
                                    ? (chargeIsRange ? sc + " kg" : "À définir")
                                    : `${sc}${chargeNumeric ? " kg" : ""}`
                              }
                              className={chargeNeedsInput && !(isValidated && validation?.actual_charge) ? "text-orange-500" : "text-foreground"}
                            />
                          )}

                          {(serie.tempo || exercise.tempo) && (
                            <StatBlock label="Tempo" value={serie.tempo || exercise.tempo} className="text-purple-500" />
                          )}
                        </div>

                          {serie.commentaire && (
                            <span className="basis-full text-muted-foreground italic text-xs whitespace-pre-wrap break-words">"{serie.commentaire}"</span>
                          )}
                        </div>

                        {/* Action */}
                        {!isValidated ? (
                          <button
                            onClick={(e) => { e.stopPropagation(); handleValidateSerie(idx); }}
                            className="shrink-0 h-8 w-8 rounded-lg bg-primary text-primary-foreground flex items-center justify-center active:scale-95 transition-transform"
                            aria-label="Valider la série"
                          >
                            <Check className="h-4 w-4" />
                          </button>
                        ) : (
                          <div className="shrink-0 flex flex-col items-end gap-0.5 min-w-[52px]">
                            {validation.rpe != null && (
                              <>
                                <span className="text-[9px] uppercase tracking-wide text-muted-foreground leading-none">Ton RPE</span>
                                <span className="text-base font-extrabold leading-none" style={{ color: rpeColor || undefined, fontFamily: "'Sora', system-ui, sans-serif" }}>{validation.rpe}</span>
                              </>
                            )}
                            {validation.actual_charge && String(validation.actual_charge) !== sc && (
                              <span className="text-[10px] text-muted-foreground leading-none">{validation.actual_charge}{/^\d+(\.\d+)?$/.test(String(validation.actual_charge)) ? " kg" : ""}</span>
                            )}
                            <button
                              onClick={(e) => { e.stopPropagation(); handleValidateSerie(idx); }}
                              className="text-[10px] text-primary underline underline-offset-2"
                            >
                              Modifier
                            </button>
                          </div>
                        )}
                      </div>
                      {!isValidated && (serie.recuperation || exercise.recuperation) && (
                        <p className="text-center text-[11px] text-muted-foreground/80">⏱ récup {serie.recuperation || exercise.recuperation}</p>
                      )}
                      </motion.div>
                    );
                  })}
                </div>
              )}

              {seriesCollapsed && (
                <div className="text-sm text-muted-foreground text-center py-2">
                  {completedSets} série{completedSets > 1 ? "s" : ""} validée{completedSets > 1 ? "s" : ""} sur {seriesData.length}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Tempo card */}
        {exercise.tempo && !seriesData.some((s: any) => s.tempo) && (
          <Card className="border border-purple-500/30 bg-purple-500/5">
            <CardContent className="p-2 sm:p-3">
              <div className="flex items-center justify-between gap-1 sm:gap-2 mb-1">
                <div className="flex items-center gap-1 sm:gap-2">
                  <Clock className="h-4 w-4 sm:h-5 sm:w-5 text-purple-600" />
                  <span className="text-xs sm:text-sm font-semibold text-purple-600 uppercase">Tempo</span>
                </div>
                <TempoExplanationDialog />
              </div>
              <p className="text-2xl sm:text-3xl font-bold">{exercise.tempo}</p>
            </CardContent>
          </Card>
        )}

        {/* Notes du coach */}
        {exercise.commentaire && (
          <Card className="border-2 border-primary/20">
            <CardContent className="p-3 sm:p-4">
              <div className="flex items-start gap-2">
                <span className="text-lg sm:text-xl">📝</span>
                <div className="flex-1">
                  <p className="text-xs sm:text-sm font-semibold text-primary mb-1">Notes du coach</p>
                  <p className="text-sm leading-relaxed">{exercise.commentaire}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Demande de vidéo du coach */}
        {exercise.request_video && (
          <Card className="border-2 border-blue-500/30 bg-blue-500/5">
            <CardContent className="p-3 sm:p-4">
              <div className="flex items-start gap-3">
                <div className="p-2 bg-blue-500/20 rounded-full">
                  <Video className="h-5 w-5 text-blue-600" />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-semibold text-blue-700 mb-1">
                    📹 {coachName.charAt(0).toUpperCase() + coachName.slice(1)} souhaite voir ta technique
                  </p>
                  <p className="text-xs text-muted-foreground mb-3">
                    Pense à enregistrer une vidéo de cet exercice pour que ton coach puisse t'aider à progresser.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowVideoDialog(true)}
                    className="border-blue-500/50 text-blue-700 hover:bg-blue-500/10"
                  >
                    <MessageSquare className="h-4 w-4 mr-2" />
                    Envoyer une vidéo
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Bouton exercice terminé */}
        <Button onClick={() => setDialogOpen(true)} size="lg" className="w-full">
          Exercice terminé
        </Button>

        {/* Rappel discret pour la vidéo */}
        {exercise.request_video && dialogOpen && (
          <div className="fixed bottom-24 left-4 right-4 z-40 animate-in slide-in-from-bottom-4">
            <Card className="bg-blue-50 border-blue-200 shadow-lg">
              <CardContent className="p-3 flex items-center gap-2">
                <Video className="h-4 w-4 text-blue-600 shrink-0" />
                <p className="text-xs text-blue-700">
                  N'oublie pas d'envoyer ta vidéo à {coachName} ! 🎥
                </p>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}