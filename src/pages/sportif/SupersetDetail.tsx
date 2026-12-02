import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { parseRecupSeconds } from "@/lib/parseRecup";
import { Timer, Video, Zap, Weight, Repeat, Clock, Check, ChevronDown, ChevronUp, ArrowLeft, Plus, Minus, Play } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { useToast } from "@/hooks/use-toast";
import { ExerciseFeedbackDialog } from "@/components/ExerciseFeedbackDialog";
import { CelebrationOverlay } from "@/components/CelebrationOverlay";
import { TimerOverlay } from "@/components/TimerOverlay";
import { TempoExplanationDialog } from "@/components/TempoExplanationDialog";
import { RPEExplanationDialog } from "@/components/RPEExplanationDialog";
import { UniversalTimer, UniversalTimerRef } from "@/components/UniversalTimer";
import type { TimerStep } from "@/hooks/useUniversalTimer";
import { GuidedOverlay, type GuidedStep } from "@/components/GuidedOverlay";
import { FloatingSessionTimer } from "@/components/FloatingSessionTimer";
import { calculate1RM, parseWeight, parseReps, shouldRecordMax } from "@/lib/maxCalculations";
import { useRecoveryTimer } from "@/hooks/useRecoveryTimer";
import { useWakeLock } from "@/hooks/useWakeLock";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ExerciseVideoDialog } from "@/components/ExerciseVideoDialog";

const SS_RPE_WORDS: Record<number, string> = { 1: "Repos", 2: "Très facile", 3: "Facile", 4: "Confortable", 5: "Modéré", 6: "Soutenu", 7: "Difficile", 8: "Intense", 9: "Extrême", 10: "Maximal" };
const ssRpeWord = (v: number) => SS_RPE_WORDS[Math.round(v)] || `${v}`;

interface SerieDetail {
  reps?: string;
  charge?: string;
  rpe?: string;
  tempo?: string;
  commentaire?: string;
  recuperation?: string;
}

interface SerieValidation {
  validated: boolean;
  rpe: number | null;
  actual_reps?: string | null;
  actual_charge?: string | null;
  modification_type?: "failure" | "too_easy" | null;
}

export default function SupersetDetail() {
  useWakeLock(true);
  const { sessionId, supersetId } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [exercises, setExercises] = useState<any[]>([]); // All exercises in superset (not deduplicated)
  const [loading, setLoading] = useState(true);
  const [weekId, setWeekId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [showCelebration, setShowCelebration] = useState(false);
  const [videoUrls, setVideoUrls] = useState<Record<string, string>>({});
  const [showRecoveryOverlay, setShowRecoveryOverlay] = useState(false);
  const [seriesCollapsed, setSeriesCollapsed] = useState(false);
  const [showChainOverlay, setShowChainOverlay] = useState(false);
  const [chainExerciseName, setChainExerciseName] = useState("");
  const [showRoundCelebration, setShowRoundCelebration] = useState(false);
  const [completedRoundNumber, setCompletedRoundNumber] = useState(0);
  const [pendingRoundRecovery, setPendingRoundRecovery] = useState<string | null>(null);

  // Per-series validation: indexed by global series index (round * numExercises + exerciseIdx)
  const [serieValidations, setSerieValidations] = useState<SerieValidation[]>([]);
  const [editMode, setEditMode] = useState(false);
  const [rpeDialogOpen, setRpeDialogOpen] = useState(false);
  const [rpeDialogSerieIndex, setRpeDialogSerieIndex] = useState<number | null>(null);
  const [rpeInputValue, setRpeInputValue] = useState("");
  const [rpeActualReps, setRpeActualReps] = useState("");
  const [rpeActualCharge, setRpeActualCharge] = useState("");
  const [modificationType, setModificationType] = useState<"none" | "failure" | "too_easy">("none");
  const [computedAvgRpe, setComputedAvgRpe] = useState<string | undefined>(undefined);
  // AMRAP counter (simple round count, no per-exercise validation)
  const [amrapRounds, setAmrapRounds] = useState(0);
  // "??" / range charge management: per exercise index
  const [isChargeRequired, setIsChargeRequired] = useState(false);
  const [chargeRangeOptions, setChargeRangeOptions] = useState<[string, string] | null>(null);
  const [suggestedChargeByExIdx, setSuggestedChargeByExIdx] = useState<Record<number, string>>({});
  // range reps management
  const [isRepsRequired, setIsRepsRequired] = useState(false);
  const [repsRangeOptions, setRepsRangeOptions] = useState<[string, string] | null>(null);

  const {
    timers,
    isRunning: timersRunning,
    startTimer,
    pauseTimer,
    resetTimer,
    formatTime: formatTimerTime,
  } = useRecoveryTimer();

  const timerRef = useRef<UniversalTimerRef>(null);
  const [guidedSteps, setGuidedSteps] = useState<GuidedStep[]>([]);
  const [guidedOpen, setGuidedOpen] = useState(false);
  const [serieComments, setSerieComments] = useState<Record<number, string>>({});
  const [guidedComment, setGuidedComment] = useState("");

  // Lance le minuteur pour UN exercice en durée dans le superset (1 série).
  // En « par côté » : côté 1 → pause → côté 2. Sinon simple compte à rebours.
  const launchExerciseTimer = (ex: any, durationSec: number) => {
    if (!durationSec || durationSec <= 0) return;
    if (ex?.per_side) {
      timerRef.current?.openWithSettings({
        type: 'tabata',
        workTime: durationSec,
        restTime: 0,
        rounds: 1,
        perSide: true,
      });
    } else {
      timerRef.current?.openWithSettings({ type: 'countdown', duration: durationSec });
    }
  };

  // Parse une récup texte en secondes (source unique partagée).
  const parseSecs = (s?: string | null): number => parseRecupSeconds(s);

  // Tous les exos du superset sont en durée → on peut lancer un Tabata qui enchaîne les deux.
  const allDuration = () => exercises.length > 0 && exercises.every((e: any) => e?.is_duration);

  // Lance un Tabata « superset » : enchaîne les exos (+ côtés) puis la récup, répété sur les séries.
  const launchSupersetTabata = () => {
    const colors = ["#c9944a", "#8b5cf6", "#06b6d4", "#ec4899"];
    const steps: TimerStep[] = [];
    exercises.forEach((ex: any, idx: number) => {
      const sd = getSeriesDataForExercise(ex)[0] || {};
      const dur = parseInt(String(sd.reps || ex.reps)) || 20;
      const col = colors[idx % 4];
      if (ex.per_side) {
        steps.push({ label: `🔥 ${ex.exercice} — côté 1`, duration: dur, kind: 'work', color: col });
        steps.push({ label: `🔄 ${ex.exercice} — change de côté`, duration: 5, kind: 'change', color: '#f59e0b' });
        steps.push({ label: `🔥 ${ex.exercice} — côté 2`, duration: dur, kind: 'work', color: col });
      } else {
        steps.push({ label: `🔥 ${ex.exercice}`, duration: dur, kind: 'work', color: col });
      }
      // Transition de 10 s entre deux exercices (le temps de se replacer)
      const next: any = exercises[idx + 1];
      if (next) {
        steps.push({ label: `⏱ Transition → ${next.exercice}`, duration: 10, kind: 'change', color: '#f59e0b' });
      }
    });
    const lastEx: any = exercises[exercises.length - 1];
    const recupSec = parseSecs(getSeriesDataForExercise(lastEx)[0]?.recuperation || lastEx?.recuperation) || 90;
    steps.push({ label: '😮‍💨 Récupère', duration: recupSec, kind: 'rest', color: '#5aa9e6' });
    timerRef.current?.openWithSettings({ type: 'sequence', steps, rounds: totalRounds });
  };

  // RPE saisi pendant la récup du Tabata superset → valide UN exercice de la série.
  const validateExoFromTimer = (roundIdx: number, exIdx: number, rpe: number) => {
    if (roundIdx < 0 || roundIdx >= totalRounds || exIdx < 0 || exIdx >= exercises.length) return;
    setSerieValidations((prev) => {
      const vIdx = getValidationIndex(roundIdx, exIdx);
      if (!prev[vIdx]) return prev;
      const nv = [...prev];
      nv[vIdx] = { ...nv[vIdx], validated: true, rpe };
      return nv;
    });
    toast({ title: `${(exercises[exIdx] as any)?.exercice || "Exercice"} validé`, description: `RPE ressenti : ${rpe}` });
  };

  // Cibles RPE (un RPE par exercice) affichées pendant la récup du Tabata superset.
  const rpeTargets = exercises.map((ex: any, idx: number) => ({
    id: String(idx),
    label: ex.exercice,
    color: ["#c9944a", "#8b5cf6", "#06b6d4", "#ec4899"][idx % 4],
  }));

  // ── Mode guidé pas-à-pas (superset) ──
  const guidedCommentsRef = useRef<Record<string, string>>({});
  const validateExoGuided = (roundIdx: number, exIdx: number, data: { reps?: string; charge?: string }) => {
    if (roundIdx < 0 || roundIdx >= totalRounds || exIdx < 0 || exIdx >= exercises.length) return;
    setSerieValidations((prev) => {
      const vIdx = getValidationIndex(roundIdx, exIdx);
      if (!prev[vIdx]) return prev;
      const nv = [...prev];
      nv[vIdx] = { ...nv[vIdx], validated: true, actual_reps: data.reps?.trim() || nv[vIdx].actual_reps || null, actual_charge: data.charge?.trim() || nv[vIdx].actual_charge || null };
      return nv;
    });
  };
  const skipExoGuided = async (exIdx: number) => {
    const ex: any = exercises[exIdx];
    if (!ex?.id) return;
    const { error } = await supabase.from("session_exercises").update({ skipped: true }).eq("id", ex.id);
    if (error) { toast({ title: "Erreur", description: "Action impossible", variant: "destructive" }); return; }
    toast({ title: "Noté", description: `Le coach verra que « ${ex.exercice} » n'a pas été fait` });
  };
  const buildSupersetGuidedSteps = (): GuidedStep[] => {
    const steps: GuidedStep[] = [];
    const colors = ["#c9944a", "#8b5cf6", "#06b6d4", "#ec4899"];
    const lastEx: any = exercises[exercises.length - 1];
    const endRecup = parseSecs(getSeriesDataForExercise(lastEx)[0]?.recuperation || lastEx?.recuperation) || 0;
    const valOf = (ex: any, sd: any, f: string) => (sd?.[f] ?? ex?.[f] ?? "").toString().trim();
    const previewRound = (r: number) => {
      const parts: string[] = [];
      exercises.forEach((ex: any) => {
        const cur = getSeriesDataForExercise(ex)[r] || {};
        const nxt = getSeriesDataForExercise(ex)[r + 1] || {};
        const isDur = ex.is_duration === true;
        const ch: string[] = [];
        const cr = valOf(ex, cur, "reps"), nr = valOf(ex, nxt, "reps");
        if (nr && cr !== nr) ch.push(`${isDur ? "durée" : ex.is_distance ? "distance" : (ex as any).is_calories ? "kcal" : "reps"} ${nr}${isDur ? "s" : ex.is_distance ? "m" : (ex as any).is_calories ? "kcal" : ""}`);
        const cc = valOf(ex, cur, "charge"), nc = valOf(ex, nxt, "charge");
        if (nc && cc !== nc) ch.push(`charge ${nc}${/^\d+(\.\d+)?$/.test(nc) ? " kg" : ""}`);
        const ct = valOf(ex, cur, "tempo"), nt = valOf(ex, nxt, "tempo");
        if (nt && ct !== nt) ch.push(`tempo ${nt}`);
        if (ch.length) parts.push(`${ex.exercice} : ${ch.join(" · ")}`);
      });
      return parts.length ? `Change : ${parts.join(" ; ")}` : "Série suivante identique";
    };
    for (let r = 0; r < totalRounds; r++) {
      // Reprise : on saute les séries déjà entièrement validées (pas de retour à 0)
      if (exercises.every((_, e) => serieValidations[getValidationIndex(r, e)]?.validated)) continue;
      exercises.forEach((ex: any, exIdx: number) => {
        const sd = getSeriesDataForExercise(ex)[r] || getSeriesDataForExercise(ex)[0] || {};
        const isDur = ex.is_duration === true;
        const chargeRaw = (sd.charge || ex.charge || "").toString().trim();
        const chargeNeedsInput = chargeRaw === "??" || /^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/.test(chargeRaw);
        const isPct = /%/.test(chargeRaw);
        const dur = isDur ? (parseInt(String(sd.reps || ex.reps)) || 0) : 0;
        const perSide = ex.per_side === true;
        const base = {
          exName: ex.exercice, exNumber: exIdx + 1, exColor: colors[exIdx % 4],
          serieLabel: `Série ${r + 1} / ${totalRounds}`,
          isDuration: isDur, seconds: dur,
          targetReps: isDur ? undefined : String(sd.reps || ex.reps || ""),
          targetCharge: chargeNeedsInput || isPct ? "" : chargeRaw,
          chargeNeedsInput,
          refCharge: chargeNeedsInput ? "à définir" : (chargeRaw ? `${chargeRaw}${/^\d+(\.\d+)?$/.test(chargeRaw) ? " kg" : ""}` : undefined),
          refRpe: (sd.rpe || ex.rpe) ? String(sd.rpe || ex.rpe) : undefined,
          refTempo: (sd.tempo || ex.tempo) ? String(sd.tempo || ex.tempo) : undefined,
          videoUrl: videoUrls[ex.exercice] || undefined,
          isDistance: ex.is_distance === true, perSide,
          onSkip: () => skipExoGuided(exIdx),
        };
        const pushWork = (id: string, phaseLabel: string | undefined, withDone: boolean) => {
          const chained = steps.length > 0 && steps[steps.length - 1].type === "work";
          const firstDurWork = isDur && !steps.some((s) => s.type === "work" && s.isDuration);
          steps.push({
            ...base, id, type: "work", phaseLabel, phaseColor: colors[exIdx % 4],
            autoStart: chained, prepSeconds: firstDurWork ? 10 : 0,
            onDone: withDone ? (d) => validateExoGuided(r, exIdx, d) : undefined,
          });
        };
        if (isDur && perSide) {
          pushWork(`w${r}-${exIdx}a`, "🔥 Côté 1", false);
          pushWork(`w${r}-${exIdx}b`, "🔥 Côté 2", true);
        } else {
          pushWork(`w${r}-${exIdx}`, isDur ? "🔥 Vas-y" : undefined, true);
        }
      });
      steps.push({
        id: `r${r}`, type: "recup", seconds: r < totalRounds - 1 ? endRecup : 0,
        nextLabel: r < totalRounds - 1 ? `Série ${r + 2}` : "Fin du superset",
        nextPreview: r < totalRounds - 1 ? previewRound(r) : undefined,
        rpeTargets,
        onRpe: (rpe, targetId) => validateExoFromTimer(r, Number(targetId), rpe),
        onComment: (text) => { exercises.forEach((_, exIdx) => { guidedCommentsRef.current[`${exIdx}:${r}`] = text; }); setSerieComments((p) => ({ ...p, [r]: text })); },
      });
    }
    return steps;
  };
  const startGuided = () => {
    if (!exercises.length || totalRounds <= 0) return;
    guidedCommentsRef.current = {};
    setSerieComments({});
    setGuidedComment("");
    setGuidedSteps(buildSupersetGuidedSteps());
    setGuidedOpen(true);
  };
  // En fin de guidé : agrège les commentaires par série pour CHAQUE exo (sportif_comment, vu par le coach).
  const finishGuided = async () => {
    const comments = guidedCommentsRef.current;
    if (!Object.values(comments).some((c) => c && c.trim())) return;
    // Préremplit le bilan de fin avec un commentaire par série
    setGuidedComment(Array.from({ length: totalRounds }, (_, r) => `- Série ${r + 1} : ${serieComments[r]?.trim() || comments[`0:${r}`]?.trim() || "pas de commentaire"}`).join("\n"));
    for (let exIdx = 0; exIdx < exercises.length; exIdx++) {
      const ex: any = exercises[exIdx];
      const hasAny = Array.from({ length: totalRounds }, (_, r) => comments[`${exIdx}:${r}`]).some((c) => c && c.trim());
      if (!hasAny || !ex?.id) continue;
      const lines = Array.from({ length: totalRounds }, (_, r) => `- Série ${r + 1} : ${comments[`${exIdx}:${r}`]?.trim() || "pas de commentaire"}`).join("\n");
      await supabase.from("session_exercises").update({ sportif_comment: lines }).eq("id", ex.id);
    }
  };
  // Ouvre le bilan de fin APRÈS la fermeture du mode guidé.
  const afterGuided = async () => {
    await finishGuided();
    setSerieValidations((prev) => {
      if (prev.length > 0 && prev.every((s) => s.validated)) openDialogWithChargeCheck(prev);
      return prev;
    });
  };

  const recoveryTimerId = `superset-recovery-${supersetId}`;
  const recoveryTime = timers[recoveryTimerId] || 0;
  const isRecoveryRunning = timersRunning[recoveryTimerId] || false;

  useEffect(() => {
    loadSupersetDetail();

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      // Restaurer uniquement les validations depuis localStorage (pas de rechargement réseau)
      const savedValidations = localStorage.getItem(`superset-series-validations-${supersetId}`);
      if (savedValidations) {
        try { setSerieValidations(JSON.parse(savedValidations)); } catch { /* ignore */ }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [supersetId]);

  const loadSupersetDetail = async () => {
    setLoading(true);

    const { data, error } = await supabase
      .from("session_exercises")
      .select("*")
      .eq("super_set_group", supersetId)
      .order("exercise_order");

    if (error) {
      console.error("Erreur lors du chargement du superset:", error);
      setLoading(false);
      return;
    }

    if (!data || data.length === 0) {
      setLoading(false);
      return;
    }

    // Deduplicate by exercise name for display (keep unique exercises)
    const uniqueExercises = data.reduce((acc: any[], current: any) => {
      if (!acc.find((ex) => ex.exercice === current.exercice)) {
        acc.push(current);
      }
      return acc;
    }, []);

    setExercises(uniqueExercises);

    // Load video URLs
    const exerciseNames = uniqueExercises.map((ex: any) => ex.exercice).filter(Boolean);
    if (exerciseNames.length > 0) {
      const { data: libraryData } = await supabase
        .from("exercise_library")
        .select("name, video_url")
        .in("name", exerciseNames);

      if (libraryData) {
        const videoMap: Record<string, string> = {};
        libraryData.forEach((row: any) => {
          if (row.video_url) videoMap[row.name] = row.video_url;
        });
        setVideoUrls(videoMap);
      }
    }

    // Get weekId
    const { data: sessionRow } = await supabase
      .from("training_sessions")
      .select("week_id")
      .eq("id", data[0].session_id)
      .maybeSingle();
    if (sessionRow?.week_id) setWeekId(sessionRow.week_id);

    setLoading(false);
  };

  // Build the series data for each exercise
  const getSeriesDataForExercise = (exercise: any): SerieDetail[] => {
    let details: SerieDetail[] = [];
    if (exercise.serie_details) {
      try {
        details = typeof exercise.serie_details === 'string'
          ? JSON.parse(exercise.serie_details)
          : exercise.serie_details;
      } catch (e) { details = []; }
    }

    const totalSets = exercise.series ? parseInt(exercise.series) : 0;
    if (totalSets === 0) return [];

    const series: SerieDetail[] = [];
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

  // AMRAP detection
  const rawSeries = exercises[0]?.series ?? "1";
  const amrapMatch = String(rawSeries).match(/^amrap:(\d+)$/);
  const isAmrap = !!amrapMatch;
  const amrapSeconds = amrapMatch ? parseInt(amrapMatch[1]) : null;
  const amrapMinutes = amrapSeconds ? Math.floor(amrapSeconds / 60) : null;
  const amrapLabel = amrapSeconds
    ? (amrapMinutes && amrapMinutes >= 60
        ? `${Math.floor(amrapMinutes / 60)}h${amrapMinutes % 60 > 0 ? `${(amrapMinutes % 60).toString().padStart(2, "0")}min` : ""}`
        : `${amrapMinutes} min`)
    : null;

  // Total number of rounds (series count from first exercise; AMRAP uses a large cap)
  const AMRAP_CAP = 30;
  const totalRounds = exercises.length > 0
    ? (isAmrap ? AMRAP_CAP : (exercises[0].series ? parseInt(exercises[0].series) || 0 : 0))
    : 0;
  const totalValidationSlots = totalRounds * exercises.length;

  // Initialize validations
  useEffect(() => {
    if (exercises.length > 0 && totalRounds > 0) {
      const savedValidations = localStorage.getItem(`superset-series-validations-${supersetId}`);
      if (savedValidations) {
        try {
          const parsed = JSON.parse(savedValidations);
          if (Array.isArray(parsed) && parsed.length === totalValidationSlots) {
            setSerieValidations(parsed);
            return;
          }
        } catch (e) {}
      }
      setSerieValidations(Array.from({ length: totalValidationSlots }, () => ({ validated: false, rpe: null })));
    }
  }, [exercises.length, totalRounds]);

  // Save validations
  useEffect(() => {
    if (supersetId && serieValidations.length > 0) {
      localStorage.setItem(`superset-series-validations-${supersetId}`, JSON.stringify(serieValidations));
    }
  }, [serieValidations, supersetId]);

  const getValidationIndex = (roundIdx: number, exIdx: number) => roundIdx * exercises.length + exIdx;

  const completedCount = serieValidations.filter(s => s.validated).length;
  const completedRounds = Array.from({ length: totalRounds }).filter((_, r) => exercises.every((_, e) => serieValidations[r * exercises.length + e]?.validated)).length;
  const allValidated = serieValidations.length > 0 && serieValidations.every(s => s.validated);

  const handleValidateSerie = (roundIdx: number, exIdx: number) => {
    const idx = getValidationIndex(roundIdx, exIdx);
    setRpeDialogSerieIndex(idx);

    // Get coach RPE for this specific series
    const seriesData = getSeriesDataForExercise(exercises[exIdx]);
    const coachRpe = seriesData[roundIdx]?.rpe;
    const defaultVal = coachRpe ? String(Math.min(10, Math.max(1, parseInt(coachRpe)))) : "7";
    setRpeInputValue(defaultVal);

    // Detect "??" or range (e.g. "25-30") charge → required input
    const serieCharge = (seriesData[roundIdx]?.charge || exercises[exIdx]?.charge || "").trim();
    const chargeRangeMatch = serieCharge.match(/^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/);
    const chargeIsUnknown = serieCharge === "??" || !!chargeRangeMatch;
    setIsChargeRequired(chargeIsUnknown);
    setChargeRangeOptions(chargeRangeMatch ? [chargeRangeMatch[1].replace(",", "."), chargeRangeMatch[2].replace(",", ".")] : null);

    // Detect range reps (e.g. "8-10") → required input
    const serieReps = (seriesData[roundIdx]?.reps || exercises[exIdx]?.reps || "").trim();
    const repsRangeMatch = serieReps.match(/^(\d+)\s*-\s*(\d+)$/);
    setIsRepsRequired(!!repsRangeMatch);
    setRepsRangeOptions(repsRangeMatch ? [repsRangeMatch[1], repsRangeMatch[2]] : null);

    // Pre-fill with suggestion from previous round (same exercise)
    setRpeActualCharge(chargeIsUnknown && suggestedChargeByExIdx[exIdx] ? suggestedChargeByExIdx[exIdx] : "");
    setRpeActualReps("");
    setModificationType("none");
    setRpeDialogOpen(true);
  };

  const handleRpeSubmit = () => {
    const rpeNumber = Number(rpeInputValue) || 7;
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

    const exIdx = rpeDialogSerieIndex % exercises.length;
    const roundIdx = Math.floor(rpeDialogSerieIndex / exercises.length);
    const hasModif = modificationType !== "none";
    const actualCharge = isChargeRequired && rpeActualCharge.trim()
      ? rpeActualCharge.trim()
      : (hasModif && rpeActualCharge.trim() ? rpeActualCharge.trim() : null);
    const actualReps = isRepsRequired && rpeActualReps.trim()
      ? rpeActualReps.trim()
      : (hasModif && rpeActualReps.trim() ? rpeActualReps.trim() : null);

    const newValidations = [...serieValidations];
    newValidations[rpeDialogSerieIndex] = {
      validated: true,
      rpe: rpeNumber,
      actual_reps: actualReps,
      actual_charge: actualCharge,
      modification_type: hasModif ? modificationType : null,
    };
    setSerieValidations(newValidations);

    // Propagate charge as suggestion for next round (same exercise)
    if (isChargeRequired && rpeActualCharge.trim()) {
      setSuggestedChargeByExIdx(prev => ({ ...prev, [exIdx]: rpeActualCharge.trim() }));
    }

    setRpeDialogOpen(false);
    setRpeDialogSerieIndex(null);
    setRpeInputValue("");
    setRpeActualReps("");
    setRpeActualCharge("");
    setModificationType("none");
    setIsChargeRequired(false);
    setChargeRangeOptions(null);
    setIsRepsRequired(false);
    setRepsRangeOptions(null);

    // Position already computed above (exIdx, roundIdx)

    // Check if all validated → feedback dialog
    const allNowValidated = newValidations.every(s => s.validated);
    if (allNowValidated && newValidations.length > 0) {
      const avgRpe = Math.round(newValidations.reduce((sum, s) => sum + (s.rpe || 0), 0) / newValidations.length);
      setComputedAvgRpe(avgRpe.toString());
      openDialogWithChargeCheck(newValidations);
      return;
    }

    // Check if this round is complete (for recovery between rounds, no celebration)
    const roundComplete = exercises.every((_, eIdx) => {
      const vIdx = getValidationIndex(roundIdx, eIdx);
      return newValidations[vIdx]?.validated;
    });

    if (roundComplete) {
      // Round finished but not all sets → just start recovery if available
      const lastExIdx = exercises.length - 1;
      const lastExSeriesData = getSeriesDataForExercise(exercises[lastExIdx]);
      const roundRecup = lastExSeriesData[roundIdx]?.recuperation || exercises[lastExIdx]?.recuperation;
      
      if (roundRecup) {
        startTimer(recoveryTimerId, roundRecup);
        setShowRecoveryOverlay(true);
      }
      return;
    }

    // Not round complete: there's a next exercise in this round
    const nextExIdx = exIdx + 1;
    if (nextExIdx < exercises.length) {
      const seriesData = getSeriesDataForExercise(exercises[exIdx]);
      const recup = seriesData[roundIdx]?.recuperation || exercises[exIdx]?.recuperation;

      if (recup) {
        // Show recovery timer
        startTimer(recoveryTimerId, recup);
        setShowRecoveryOverlay(true);
      } else {
        // No recovery → show "Enchaîné" for 1.5s
        setChainExerciseName(exercises[nextExIdx]?.exercice || "");
        setShowChainOverlay(true);
        setTimeout(() => setShowChainOverlay(false), 1500);
      }
    }
  };

  const chargeNeedsValue = (c: string) => {
    const t = (c || "").trim();
    return t === "??" || /^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/.test(t);
  };

  const openDialogWithChargeCheck = (currentValidations?: typeof serieValidations) => {
    const vals = currentValidations ?? serieValidations;
    for (let r = 0; r < totalRounds; r++) {
      for (let e = 0; e < exercises.length; e++) {
        const seriesData = getSeriesDataForExercise(exercises[e]);
        const prescribed = (seriesData[r]?.charge || exercises[e]?.charge || "").toString();
        if (chargeNeedsValue(prescribed)) {
          const vIdx = getValidationIndex(r, e);
          const sv = vals[vIdx];
          if (!sv?.validated) continue;
          if (!sv?.actual_charge || !String(sv.actual_charge).trim()) {
            toast({ title: "Charge manquante", description: `Indique la charge utilisée pour ${exercises[e].exercice} — série ${r + 1}`, variant: "destructive" });
            return;
          }
        }
      }
    }
    setDialogOpen(true);
  };

  const handleValidateFeedback = async (rpe: string, comment: string) => {
    const rpeValue = rpe ? parseInt(rpe) : null;

    // Compute average from per-serie RPEs
    const serieRpes = serieValidations.filter(s => s.rpe !== null).map(s => s.rpe!);
    const finalRpe = serieRpes.length > 0
      ? Math.round(serieRpes.reduce((a, b) => a + b, 0) / serieRpes.length)
      : rpeValue;

    // Update all exercises in the superset
    const { data: allExerciseRows } = await supabase
      .from("session_exercises")
      .select("*")
      .eq("super_set_group", supersetId);

    if (!allExerciseRows) return;

    for (let i = 0; i < allExerciseRows.length; i++) {
      const exercise = allExerciseRows[i];
      // Build per-serie RPE for this exercise
      const exIdx = exercises.findIndex(e => e.id === exercise.id);
      let perSerieRpe: { rpe: number | null; actual_reps?: string | null; actual_charge?: string | null; modification_type?: string | null }[] = [];
      if (isAmrap) {
        // AMRAP: encode round count as an array of nulls (length = rounds done)
        perSerieRpe = Array.from({ length: amrapRounds }, () => ({ rpe: null }));
      } else if (exIdx >= 0) {
        for (let r = 0; r < totalRounds; r++) {
          const vIdx = r * exercises.length + exIdx;
          const sv = serieValidations[vIdx];
          perSerieRpe.push({
            rpe: sv?.rpe ?? null,
            actual_reps: sv?.actual_reps ?? null,
            actual_charge: sv?.actual_charge ?? null,
            modification_type: sv?.modification_type ?? null,
          });
        }
      }

      const { error } = await supabase
        .from("session_exercises")
        .update({
          sportif_comment: comment.trim() || null,
          sportif_rpe: finalRpe,
          sportif_feedback_at: new Date().toISOString(),
          serie_rpe_details: perSerieRpe.length > 0 ? perSerieRpe : null,
        } as any)
        .eq("id", exercise.id);

      if (error) {
        console.error("Erreur lors de la sauvegarde:", error);
        toast({ title: "Erreur", description: "Impossible de sauvegarder", variant: "destructive" });
        throw error;
      }

      if (finalRpe && shouldRecordMax(exercise.charge, exercise.reps, finalRpe)) {
        await recordTheoreticalMax(exercise, finalRpe);
      }
    }

    toast({ title: "Superset validé !", description: "Tous les exercices ont été enregistrés" });

    // Cleanup
    localStorage.removeItem(`superset-series-validations-${supersetId}`);
    localStorage.removeItem(`superset-progress-${supersetId}`);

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
        .select("weight_kg")
        .eq("athlete_id", user.id)
        .eq("exercise_id", libraryData.id)
        .order("recorded_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!latestMax || theoretical1RM > latestMax.weight_kg) {
        const { error: insertError } = await supabase.from("exercise_maxes").insert({
          athlete_id: user.id,
          exercise_id: libraryData.id,
          max_type: "max_theorique",
          weight_kg: theoretical1RM,
          recorded_at: new Date().toISOString(),
          notes: `Calculé depuis: ${exercise.charge} x ${exercise.reps} reps @ RPE ${rpeValue}`,
        });

        if (!insertError) {
          toast({ title: "Max théorique enregistré", description: `${theoretical1RM} kg sur ${exercise.exercice}` });
        }
      }
    } catch (error) {
      console.error("Erreur lors de l'enregistrement du max théorique:", error);
    }
  };

  const handleCelebrationComplete = () => {
    setShowCelebration(false);
    toast({ title: "Superset terminé !", description: "Tous les rounds ont été validés" });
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

  const handleBack = () => {
    if (weekId && sessionId) {
      navigate(`/sportif/seance/${weekId}/${sessionId}`);
    } else {
      navigate("/sportif/seances");
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p className="text-muted-foreground text-sm">Chargement...</p>
      </div>
    );
  }

  if (exercises.length === 0) {
    return (
      <div className="min-h-screen p-3 sm:p-4">
        <p className="text-center text-muted-foreground text-sm mt-8">Superset introuvable</p>
      </div>
    );
  }

  // Build all series data per exercise
  const allSeriesData = exercises.map(ex => getSeriesDataForExercise(ex));

  return (
    <div className="min-h-screen bg-background pb-20">
      {sessionId && <FloatingSessionTimer sessionId={sessionId} />}
      <UniversalTimer
        ref={timerRef}
        hideTrigger
        rpeTargets={rpeTargets}
        onRpe={(rpe, round, targetId) => validateExoFromTimer(round - 1, Number(targetId), rpe)}
      />

      {guidedOpen && <GuidedOverlay steps={guidedSteps} onClose={() => setGuidedOpen(false)} onFinish={afterGuided} />}

      <CelebrationOverlay
        show={showCelebration}
        message="Superset terminé !"
        onComplete={handleCelebrationComplete}
        type="exercise"
      />

      <TimerOverlay
        show={showRecoveryOverlay}
        onClose={() => setShowRecoveryOverlay(false)}
        timeRemaining={recoveryTime}
        isRunning={isRecoveryRunning}
        onStart={() => {
          startTimer(recoveryTimerId, "1min30s");
        }}
        onPause={() => pauseTimer(recoveryTimerId)}
        onReset={() => resetTimer(recoveryTimerId)}
        title="Récupération"
      />

      {/* Chain overlay - no recovery */}
      {showChainOverlay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={() => setShowChainOverlay(false)}>
          <div className="bg-gradient-to-br from-primary to-primary/80 p-6 sm:p-8 rounded-3xl shadow-2xl text-center min-w-[260px] max-w-[90vw] animate-scale-in">
            <Zap className="h-12 w-12 text-primary-foreground mx-auto mb-3" />
            <h2 className="text-xl sm:text-2xl font-black text-primary-foreground mb-2">
              Enchaîné directement !
            </h2>
            <p className="text-lg font-semibold text-primary-foreground/90">
              {chainExerciseName}
            </p>
          </div>
        </div>
      )}

      {/* Round celebration removed - celebration only on final validation */}

      <ExerciseFeedbackDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onValidate={handleValidateFeedback}
        onCancel={() => setDialogOpen(false)}
        exerciseName="Superset"
        exerciseType="renfo"
        isRpeRequired={!allValidated}
        defaultRpe={computedAvgRpe}
        defaultComment={guidedComment}
      />

      {/* RPE Dialog for serie validation */}
      <Dialog open={rpeDialogOpen} onOpenChange={setRpeDialogOpen}>
        <DialogContent className="sm:max-w-[320px]">
          <DialogHeader>
            <DialogTitle>
              {rpeDialogSerieIndex !== null && (() => {
                const roundIdx = Math.floor(rpeDialogSerieIndex / exercises.length);
                const exIdx = rpeDialogSerieIndex % exercises.length;
                const prefix = isAmrap ? `Tour ${roundIdx + 1}` : `S${roundIdx + 1}`;
                return `${prefix} — ${exercises[exIdx]?.exercice || ""}`;
              })()}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {/* ── Charge requise ── */}
            {isChargeRequired && rpeDialogSerieIndex !== null && (() => {
              const exIdx = rpeDialogSerieIndex % exercises.length;
              const suggested = suggestedChargeByExIdx[exIdx];
              return (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-orange-600 uppercase tracking-wide">⚖️ Charge *</span>
                    {chargeRangeOptions && <span className="text-[11px] text-muted-foreground">({chargeRangeOptions[0]}–{chargeRangeOptions[1]} kg)</span>}
                  </div>
                  {chargeRangeOptions && (
                    <div className="flex gap-1.5">
                      {chargeRangeOptions.map(val => (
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
                      <button type="button" onClick={() => { const c=parseFloat(rpeActualCharge)||0; const s=c>=40?5:2.5; setRpeActualCharge(String(Math.max(0,Math.round((c-s)*4)/4))); }}
                        className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">−</button>
                      <div className="relative flex-1">
                        <Input type="number" inputMode="decimal" value={rpeActualCharge}
                          onChange={e => setRpeActualCharge(e.target.value)}
                          placeholder={suggested || chargeRangeOptions?.[0] || "ex: 60"}
                          className="h-9 text-center font-bold pr-6 text-sm" />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">kg</span>
                      </div>
                      <button type="button" onClick={() => { const c=parseFloat(rpeActualCharge)||0; const s=c>=40?5:2.5; setRpeActualCharge(String(Math.round((c+s)*4)/4)); }}
                        className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">+</button>
                    </div>
                  )}
                  {suggested && rpeActualCharge !== suggested && (
                    <button type="button" onClick={() => setRpeActualCharge(suggested)} className="text-[11px] text-primary underline">
                      ← {suggested} kg (série préc.)
                    </button>
                  )}
                </div>
              );
            })()}

            {/* ── Reps requises ── */}
            {isRepsRequired && repsRangeOptions && (
              <div className="space-y-1.5">
                <span className="text-xs font-bold text-blue-600 uppercase tracking-wide">Reps * ({repsRangeOptions[0]}–{repsRangeOptions[1]})</span>
                <div className="flex gap-1.5">
                  {repsRangeOptions.map(val => (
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
                {!repsRangeOptions.includes(rpeActualReps) && (
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => { const c=parseInt(rpeActualReps)||0; if(c>0) setRpeActualReps(String(c-1)); }}
                      className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">−</button>
                    <Input type="number" inputMode="numeric" value={rpeActualReps}
                      onChange={e => setRpeActualReps(e.target.value)}
                      placeholder={repsRangeOptions[0]} className="h-9 text-center font-bold text-sm" />
                    <button type="button" onClick={() => setRpeActualReps(String((parseInt(rpeActualReps)||0)+1))}
                      className="h-9 w-9 rounded-lg border bg-secondary text-lg font-bold shrink-0">+</button>
                  </div>
                )}
              </div>
            )}

            {/* ── RPE — pas de slider, boutons 1-10 ── */}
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
                  {[1,2,3,4,5,6,7,8,9,10].map(v => (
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

            {/* ── Modifications — 2 chips compacts ── */}
            {rpeDialogSerieIndex !== null && (() => {
              const roundIdx = Math.floor(rpeDialogSerieIndex / exercises.length);
              const exIdx = rpeDialogSerieIndex % exercises.length;
              const ex = exercises[exIdx];
              const sd = getSeriesDataForExercise(ex);
              const prescribedReps = sd[roundIdx]?.reps || ex?.reps;
              const prescribedCharge = sd[roundIdx]?.charge || ex?.charge;
              if ((!prescribedReps || isRepsRequired) && (!prescribedCharge || isChargeRequired)) return null;
              return (
                <div className="border-t pt-2 space-y-2">
                  <div className="flex gap-2">
                    <button type="button"
                      onClick={() => { setModificationType(p => p==="failure"?"none":"failure"); setRpeActualReps(""); setRpeActualCharge(""); }}
                      className={`flex-1 h-8 rounded-lg border text-xs font-medium transition-colors ${modificationType==="failure"?"border-red-400 bg-red-500/10 text-red-700":"border-border text-muted-foreground"}`}>
                      😓 Fait moins
                    </button>
                    <button type="button"
                      onClick={() => { setModificationType(p => p==="too_easy"?"none":"too_easy"); setRpeActualReps(""); setRpeActualCharge(""); }}
                      className={`flex-1 h-8 rounded-lg border text-xs font-medium transition-colors ${modificationType==="too_easy"?"border-blue-400 bg-blue-500/10 text-blue-700":"border-border text-muted-foreground"}`}>
                      💪 Ajusté
                    </button>
                  </div>
                  {modificationType !== "none" && (
                    <div className="space-y-1.5">
                      {prescribedReps && !isRepsRequired && (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground shrink-0">{(ex as any)?.is_duration ? "Durée" : (ex as any)?.is_distance ? "Distance (m)" : (ex as any)?.is_calories ? "Calories (kcal)" : "Reps"} (prévu: {prescribedReps}{(ex as any)?.is_distance ? " m" : (ex as any)?.is_calories ? " kcal" : ""})</span>
                          <Input type="number" inputMode="numeric" value={rpeActualReps}
                            onChange={e => setRpeActualReps(e.target.value)}
                            placeholder={prescribedReps} className="h-7 text-sm flex-1 min-w-0" />
                        </div>
                      )}
                      {prescribedCharge && !isChargeRequired && (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground shrink-0">Charge (prévu: {prescribedCharge})</span>
                          <Input type="number" inputMode="decimal" value={rpeActualCharge} onChange={e => setRpeActualCharge(e.target.value)}
                            placeholder={prescribedCharge} className="h-7 text-sm flex-1 min-w-0" />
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
        {/* Header */}
        <div className="flex items-center gap-3 mb-2 sm:mb-4">
          <Button variant="ghost" size="sm" onClick={handleBack} className="h-8 w-8 sm:h-10 sm:w-10 p-0">
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <h1 className="text-xl sm:text-2xl font-bold">{isAmrap ? "AMRAP" : "Superset"}</h1>
        </div>

        {/* ── AMRAP hero card ─────────────────────────────────────────── */}
        {isAmrap && (() => {
          return (
            <>
              {/* Gros encadré durée */}
              <div className="rounded-2xl border-2 border-primary bg-primary/10 p-5 text-center">
                <div className="flex items-center justify-center gap-2 mb-1">
                  <Timer className="h-5 w-5 text-primary" />
                  <span className="text-xs font-bold text-primary uppercase tracking-widest">AMRAP</span>
                </div>
                <p className="text-5xl font-black text-primary tracking-tight">{amrapLabel}</p>
                <p className="text-sm text-muted-foreground mt-1">Fais le circuit le plus de fois possible en {amrapLabel}</p>
                {amrapRounds > 0 && (
                  <div className="mt-3 inline-flex items-center gap-1.5 bg-green-500/15 text-green-600 rounded-full px-3 py-1">
                    <Check className="h-3.5 w-3.5" />
                    <span className="text-sm font-bold">{amrapRounds} tour{amrapRounds > 1 ? "s" : ""} complété{amrapRounds > 1 ? "s" : ""}</span>
                  </div>
                )}
              </div>

              {/* Circuit : exercices avec détails */}
              <Card className="border border-border/60">
                <CardContent className="p-3 sm:p-4">
                  <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-3">Le circuit</p>
                  <div className="space-y-3">
                    {exercises.map((ex, idx) => {
                      const serieRef = allSeriesData[idx]?.[0] || {};
                      const reps = serieRef.reps || (ex as any).reps;
                      const charge = serieRef.charge || (ex as any).charge;
                      const rpe = serieRef.rpe || (ex as any).rpe;
                      const tempo = serieRef.tempo || (ex as any).tempo;
                      const recup = serieRef.recuperation || (ex as any).recuperation;
                      return (
                        <div key={ex.id} className="flex items-start gap-3">
                          <span className="h-6 w-6 rounded-full bg-primary/20 text-primary text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                            {idx + 1}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-sm uppercase">{ex.exercice}</span>
                              {videoUrls[ex.exercice] && (
                                <ExerciseVideoDialog url={videoUrls[ex.exercice]} title={ex.exercice} className="text-base">🎥</ExerciseVideoDialog>
                              )}
                            </div>
                            {/* Détails en pills */}
                            <div className="flex flex-wrap gap-1 mt-1">
                              {reps && (
                                <span className="text-[11px] bg-muted rounded px-1.5 py-0.5 font-medium">
                                  {reps}{(ex as any).is_duration ? "s" : (ex as any).is_distance ? "m" : (ex as any).is_calories ? " kcal" : " reps"}
                                </span>
                              )}
                              {charge && charge !== "??" && (
                                <span className="text-[11px] bg-muted rounded px-1.5 py-0.5 font-medium">{charge}{/^\d+(\.\d+)?$/.test(charge.trim()) ? " kg" : ""}</span>
                              )}
                              {charge === "??" && (
                                <span className="text-[11px] bg-orange-500/15 text-orange-600 rounded px-1.5 py-0.5 font-medium">charge libre</span>
                              )}
                              {rpe && <span className="text-[11px] bg-muted rounded px-1.5 py-0.5 font-medium">RPE {rpe}</span>}
                              {tempo && <span className="text-[11px] bg-muted rounded px-1.5 py-0.5 font-mono">{tempo}</span>}
                              {recup && idx < exercises.length - 1 && (
                                <span className="text-[11px] text-muted-foreground">· {recup} récup</span>
                              )}
                            </div>
                            {(ex as any).commentaire && (
                              <p className="text-[11px] text-muted-foreground italic mt-1">📝 {(ex as any).commentaire}</p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>

              {/* Compteur de tours */}
              <div className="flex flex-col items-center gap-2 py-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Tours complétés</p>
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setAmrapRounds(r => Math.max(0, r - 1))}
                    className="h-12 w-12 rounded-2xl border-2 border-border bg-secondary flex items-center justify-center text-2xl font-bold active:bg-muted transition-colors"
                  >
                    −
                  </button>
                  <span className="text-5xl font-black w-16 text-center tabular-nums">{amrapRounds}</span>
                  <button
                    type="button"
                    onClick={() => setAmrapRounds(r => r + 1)}
                    className="h-12 w-12 rounded-2xl border-2 border-primary bg-primary/10 text-primary flex items-center justify-center text-2xl font-bold active:bg-primary/20 transition-colors"
                  >
                    +
                  </button>
                </div>
              </div>
            </>
          );
        })()}

        {/* ── Superset normal — En-tête consignes (une seule fois) ───────── */}
        {!isAmrap && (
          <Card className="border-2 border-primary/30">
            <CardContent className="p-3 sm:p-4">
              {/* Progression en haut */}
              <div className="flex items-center justify-between mb-3">
                <p className="text-sm font-semibold">Progression — {completedRounds}/{totalRounds} série{totalRounds > 1 ? "s" : ""}</p>
                {completedCount > 0 && (
                  <Button variant="ghost" size="sm" onClick={() => setSeriesCollapsed(!seriesCollapsed)} className="h-7 px-2">
                    {seriesCollapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
                  </Button>
                )}
              </div>
              <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden mb-3">
                <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${totalRounds ? (completedRounds / totalRounds) * 100 : 0}%` }} />
              </div>

              <Separator className="mb-3" />

              {/* Liste des exercices — noms uniquement, les consignes détaillées sont dans les séries */}
              <div className="space-y-2">
                {exercises.map((ex, idx) => {
                  const col = ["#c9944a", "#8b5cf6", "#06b6d4", "#ec4899"][idx % 4];
                  return (
                    <div key={ex.id}>
                      <div className="flex items-center gap-2">
                        <span className="flex items-center justify-center h-6 w-6 rounded-full text-sm font-extrabold shrink-0" style={{ backgroundColor: `${col}22`, color: col }}>{idx + 1}</span>
                        <span className="font-semibold text-sm uppercase">{ex.exercice}</span>
                        {videoUrls[ex.exercice] && (
                          <ExerciseVideoDialog url={videoUrls[ex.exercice]} title={ex.exercice} className="text-base">🎥</ExerciseVideoDialog>
                        )}
                      </div>
                      {(ex as any).commentaire && (
                        <p className="text-[11px] text-muted-foreground italic ml-8 mt-0.5 whitespace-pre-wrap break-words">📝 {(ex as any).commentaire}</p>
                      )}
                      {idx < exercises.length - 1 && (
                        <div className="flex items-center gap-1.5 ml-8 mt-1 text-[11px] font-medium text-primary">
                          <Zap className="h-3 w-3" /> Enchaîné — pas de repos
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Récup de fin de série */}
              {(() => {
                const lastEx = exercises[exercises.length - 1];
                const endRecup = allSeriesData[exercises.length - 1]?.[0]?.recuperation || (lastEx as any)?.recuperation;
                return endRecup ? (
                  <div className="flex items-center gap-1.5 mt-3 pt-3 border-t text-xs text-muted-foreground">
                    <Clock className="h-3.5 w-3.5" /> Récup en fin de série : {endRecup}
                  </div>
                ) : null;
              })()}

              {/* Tous les exos en durée → Tabata superset qui enchaîne les deux + récup + RPE */}
              {!allValidated && allDuration() && (
                <Button
                  onClick={launchSupersetTabata}
                  variant="outline"
                  className="w-full mt-2 h-11 gap-2"
                >
                  <Timer className="h-4 w-4" />
                  Lancer le Tabata (chrono)
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        {/* ── Récapitulatif : superset entièrement validé ── */}
        {!isAmrap && !seriesCollapsed && allValidated && !editMode && (() => {
          const word = (v: number) => (v < 5 ? "Facile" : v <= 6 ? "Modéré" : v <= 8 ? "Difficile" : "Maximal");
          const col = (v: number) => (v < 5 ? "#22c55e" : v <= 6 ? "#eab308" : v <= 8 ? "#f97316" : "#ef4444");
          return (
            <div className="space-y-3">
              <div className="flex items-center justify-between px-1">
                <p className="text-sm font-bold text-green-600" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>Superset terminé ✓</p>
                <button onClick={() => setEditMode(true)} className="text-xs font-semibold text-primary underline underline-offset-2">Modifier</button>
              </div>
              {Array.from({ length: totalRounds }, (_, roundIdx) => (
                <div key={roundIdx} className="space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground px-1">Série {roundIdx + 1}</p>
                  {exercises.map((ex, exIdx) => {
                    const v = serieValidations[getValidationIndex(roundIdx, exIdx)];
                    const sd = allSeriesData[exIdx]?.[roundIdx] || {};
                    const reps = v?.actual_reps || sd.reps || (ex as any).reps;
                    const charge = v?.actual_charge || sd.charge || (ex as any).charge;
                    const asked = sd.rpe || (ex as any).rpe;
                    return (
                      <div key={exIdx} className="flex items-center gap-3 rounded-xl border border-green-500/30 bg-green-500/[0.04] px-3 py-2.5">
                        <div className="h-7 w-7 rounded-full bg-green-600 text-white flex items-center justify-center font-bold text-xs shrink-0">{exIdx + 1}</div>
                        <div className="flex-1 min-w-0">
                          <p className="text-[12px] font-bold uppercase truncate leading-tight" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>{ex.exercice}</p>
                          <p className="text-[13px] mt-0.5"><span className="font-bold">{reps}{(ex as any).is_distance ? " m" : (ex as any).is_calories ? " kcal" : " reps"}</span>{charge ? <span className="text-muted-foreground"> · {charge}{/^\d+(\.\d+)?$/.test(String(charge)) ? " kg" : ""}</span> : null}</p>
                        </div>
                        <div className="shrink-0 flex items-center gap-3">
                          {asked && (
                            <div className="text-right"><p className="text-[9px] uppercase tracking-wide text-muted-foreground leading-none">Demandé</p><p className="text-sm font-bold text-yellow-600 leading-tight" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>{asked}</p></div>
                          )}
                          {v?.rpe != null && (
                            <div className="text-right"><p className="text-[9px] uppercase tracking-wide text-muted-foreground leading-none">Ton RPE {v.rpe}</p><p className="text-sm font-extrabold leading-tight" style={{ color: col(v.rpe), fontFamily: "'Sora', system-ui, sans-serif" }}>{word(v.rpe)}</p></div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          );
        })()}

        {/* Series rounds — hidden in AMRAP mode (counter replaces per-round cards) */}
        {!isAmrap && !seriesCollapsed && (!allValidated || editMode) && (
          <div className="space-y-4">
            {Array.from({ length: totalRounds }, (_, i) => i)
              // Les séries faites passent en bas pour laisser la place à celle à faire
              .sort((a, b) => {
                const aC = exercises.every((_, e) => serieValidations[getValidationIndex(a, e)]?.validated);
                const bC = exercises.every((_, e) => serieValidations[getValidationIndex(b, e)]?.validated);
                return Number(aC) - Number(bC) || a - b;
              })
              .map((roundIdx) => {
              const roundValidations = exercises.map((_, exIdx) => {
                const vIdx = getValidationIndex(roundIdx, exIdx);
                return serieValidations[vIdx];
              });
              const roundComplete = roundValidations.every(v => v?.validated);

              // For AMRAP: compute completed rounds so far and only show up to current + 1
              if (isAmrap) {
                let doneRounds = 0;
                for (let r = 0; r < AMRAP_CAP; r++) {
                  const ok = exercises.every((_, ei) => serieValidations[r * exercises.length + ei]?.validated === true);
                  if (ok) doneRounds = r + 1; else break;
                }
                if (roundIdx > doneRounds) return null; // hide future rounds
              }

              // Focus série en cours : 1re série non terminée
              const firstIncomplete = (() => {
                for (let r = 0; r < totalRounds; r++) {
                  if (!exercises.every((_, e) => serieValidations[getValidationIndex(r, e)]?.validated)) return r;
                }
                return totalRounds;
              })();

              // Série terminée → résumé compact (replié). Clic = rouvrir pour modifier.
              if (!isAmrap && !editMode && roundComplete) {
                const rpes = roundValidations.map(v => v?.rpe).filter(x => x != null).join(" · ");
                return (
                  <button
                    key={roundIdx}
                    onClick={() => setEditMode(true)}
                    className="w-full flex flex-wrap items-center justify-between gap-y-1 rounded-xl border border-green-500/30 bg-green-500/[0.04] px-4 py-2.5 text-left active:scale-[0.99] transition-transform"
                  >
                    <span className="flex items-center gap-2 text-sm font-bold"><Check className="h-4 w-4 text-green-600" /> Série {roundIdx + 1}</span>
                    <span className="text-xs text-muted-foreground">RPE ressenti <span className="font-semibold text-green-600">{rpes || "-"}</span></span>
                    {serieComments[roundIdx] && <span className="basis-full text-[11px] italic text-primary mt-1">📝 Toi : {serieComments[roundIdx]}</span>}
                  </button>
                );
              }
              // Série à venir (après celle en cours) → grisée
              if (!isAmrap && !editMode && roundIdx > firstIncomplete) {
                return (
                  <div key={roundIdx} className="flex items-center justify-between rounded-xl border border-dashed border-border/50 px-4 py-2.5 opacity-60">
                    <span className="text-sm font-semibold text-muted-foreground">Série {roundIdx + 1}</span>
                    <span className="text-xs text-muted-foreground">à venir</span>
                  </div>
                );
              }

              return (
                <Card key={roundIdx} className={`border-2 transition-all ${roundComplete ? "border-green-500/30 bg-green-500/5" : "border-primary bg-primary/[0.03]"}`}>
                  <CardContent className="p-3 sm:p-4">
                    <div className="flex items-center gap-2 mb-3">
                      <Badge variant={roundComplete ? "default" : "outline"} className={roundComplete ? "bg-green-600" : "border-primary/40 text-primary"}>
                        {isAmrap ? `Tour ${roundIdx + 1}` : `Série ${roundIdx + 1}`}
                      </Badge>
                      {roundComplete ? <Check className="h-4 w-4 text-green-600" /> : (!isAmrap && !editMode && roundIdx === firstIncomplete && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-primary/15 text-primary">en cours</span>
                      ))}
                    </div>

                    <div className="space-y-2">
                      {exercises.map((ex, exIdx) => {
                        const vIdx = getValidationIndex(roundIdx, exIdx);
                        const validation = serieValidations[vIdx];
                        const isValidated = validation?.validated;
                        const serieData = allSeriesData[exIdx]?.[roundIdx] || {};
                        // Repli sur les valeurs de base de l'exercice si la série n'a pas
                        // de valeur propre (sinon reps/charge/RPE n'apparaissent pas en circuit)
                        const dispReps = serieData.reps || (ex as any).reps || "";
                        const dispCharge = serieData.charge || (ex as any).charge || "";
                        const dispRpe = serieData.rpe || (ex as any).rpe || "";

                        const scRaw = (dispCharge || "").trim();
                        const chargeNeedsInput = scRaw === "??" || /^(\d+(?:[.,]\d+)?)\s*-\s*(\d+(?:[.,]\d+)?)$/.test(scRaw);
                        const chargeNumeric = /^\d+(\.\d+)?$/.test(scRaw);
                        const rpeRealized = isValidated ? validation?.rpe : null;
                        const rColor = rpeRealized == null ? null : rpeRealized < 5 ? "#22c55e" : rpeRealized <= 6 ? "#eab308" : rpeRealized <= 8 ? "#f97316" : "#ef4444";
                        // Couleur propre à chaque exercice du superset (pour repérer 1 et 2 sur chaque ligne)
                        const exColor = ["#c9944a", "#8b5cf6", "#06b6d4", "#ec4899"][exIdx % 4];
                        return (
                          <div key={`${roundIdx}-${exIdx}`}>
                            {/* Exercise row — même format que les exos simples */}
                            <div
                              onClick={() => handleValidateSerie(roundIdx, exIdx)}
                              className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl border cursor-pointer active:scale-[0.99] transition-all bg-muted/40"
                              style={{ borderColor: `${exColor}66`, boxShadow: isValidated ? `inset 3px 0 0 ${exColor}` : `inset 3px 0 0 ${exColor}55` }}
                            >
                              <div className="relative flex items-center justify-center shrink-0 h-8 w-8 rounded-full font-extrabold text-sm" style={{ backgroundColor: `${exColor}22`, color: exColor, fontFamily: "'Sora', system-ui, sans-serif" }}>
                                {exIdx + 1}
                                {isValidated && (
                                  <span className="absolute -bottom-1 -right-1 h-4 w-4 rounded-full bg-green-500 flex items-center justify-center ring-2 ring-background">
                                    <Check className="h-2.5 w-2.5 text-white" />
                                  </span>
                                )}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="grid grid-cols-2 gap-1 [&>div]:px-2 [&>div]:py-0.5 [&>div]:rounded-md [&>div]:border [&>div]:border-border/70 [&>div]:bg-card/40">
                                  {dispReps && (
                                    <div className="flex flex-col leading-none">
                                      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{ex.is_duration ? "Durée" : (ex as any).is_distance ? "Distance" : (ex as any).is_calories ? "Calories" : "Reps"}{ex.per_side ? " /côté" : ""}</span>
                                      <span className="text-sm font-bold">{isValidated && validation?.actual_reps ? validation.actual_reps : dispReps}{(ex as any).is_distance ? " m" : (ex as any).is_calories ? " kcal" : ""}</span>
                                    </div>
                                  )}
                                  {dispCharge && (
                                    <div className="flex flex-col leading-none">
                                      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Charge</span>
                                      <span className={`text-sm font-bold ${chargeNeedsInput && !(isValidated && validation?.actual_charge) ? "text-orange-500" : "text-foreground"}`}>
                                        {isValidated && validation?.actual_charge ? `${validation.actual_charge}${/^\d+(\.\d+)?$/.test(String(validation.actual_charge)) ? " kg" : ""}` : (chargeNeedsInput ? "À définir" : `${scRaw}${chargeNumeric ? " kg" : ""}`)}
                                      </span>
                                    </div>
                                  )}
                                  {dispRpe && (
                                    <div className="flex flex-col leading-none">
                                      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">RPE {dispRpe}</span>
                                      <span className="text-sm font-bold text-yellow-600">{ssRpeWord(Number(dispRpe))}</span>
                                    </div>
                                  )}
                                  {serieData.tempo && (
                                    <div className="flex flex-col leading-none">
                                      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Tempo</span>
                                      <span className="text-sm font-bold text-purple-500">{serieData.tempo}</span>
                                    </div>
                                  )}
                                </div>
                                {serieData.commentaire && (
                                  <p className="text-muted-foreground italic text-xs whitespace-pre-wrap break-words mt-1">"{serieData.commentaire}"</p>
                                )}
                              </div>

                              {!isValidated && (ex as any).is_duration && (
                                <button
                                  onClick={(e) => { e.stopPropagation(); launchExerciseTimer(ex, parseInt(String(dispReps)) || 0); }}
                                  className="shrink-0 h-8 w-8 rounded-lg bg-green-600 text-white flex items-center justify-center active:scale-95 transition-transform"
                                  aria-label="Lancer le minuteur"
                                  title={ex.per_side ? "Minuteur par côté" : "Minuteur"}
                                >
                                  <Timer className="h-4 w-4" />
                                </button>
                              )}
                              {!isValidated ? (
                                <button
                                  onClick={(e) => { e.stopPropagation(); handleValidateSerie(roundIdx, exIdx); }}
                                  className="shrink-0 h-8 w-8 rounded-lg bg-primary text-primary-foreground flex items-center justify-center active:scale-95 transition-transform"
                                  aria-label="Valider"
                                >
                                  <Check className="h-4 w-4" />
                                </button>
                              ) : (
                                <div className="shrink-0 flex flex-col items-end gap-0.5 min-w-[48px]">
                                  {rpeRealized != null && (
                                    <>
                                      <span className="text-[9px] uppercase tracking-wide text-muted-foreground leading-none">Ton RPE</span>
                                      <span className="text-base font-extrabold leading-none" style={{ color: rColor || undefined, fontFamily: "'Sora', system-ui, sans-serif" }}>{rpeRealized}</span>
                                    </>
                                  )}
                                  <button onClick={(e) => { e.stopPropagation(); handleValidateSerie(roundIdx, exIdx); }} className="text-[10px] text-primary underline underline-offset-2">Modifier</button>
                                </div>
                              )}
                            </div>

                            {/* Recovery info under each exercise */}
                            {exIdx < exercises.length - 1 ? (
                              <div className="flex items-center gap-2 py-1 px-3 text-xs text-muted-foreground">
                                {(serieData.recuperation || ex.recuperation) ? (
                                  <>
                                    <Clock className="h-3 w-3" />
                                    <span>Récup: {serieData.recuperation || ex.recuperation}</span>
                                  </>
                                ) : (
                                  <>
                                    <Zap className="h-3 w-3 text-primary" />
                                    <span className="text-primary font-medium">Enchaîné avec {exercises[exIdx + 1]?.exercice}</span>
                                  </>
                                )}
                              </div>
                            ) : (
                              /* Last exercise of the round: show round recovery */
                              (() => {
                                const lastRecup = serieData.recuperation || ex.recuperation;
                                return lastRecup ? (
                                  <div className="flex items-center gap-2 py-1 px-3 text-xs text-muted-foreground/70">
                                    <Timer className="h-3 w-3" />
                                    <span>Récup fin de {isAmrap ? "tour" : "série"}: {lastRecup}</span>
                                  </div>
                                ) : null;
                              })()
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {serieComments[roundIdx] && (
                      <p className="text-[11px] italic text-primary mt-2 px-1">📝 Toi : {serieComments[roundIdx]}</p>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        {!isAmrap && seriesCollapsed && (
          <div className="text-sm text-muted-foreground text-center py-2">
            {completedCount} exercice{completedCount > 1 ? "s" : ""} validé{completedCount > 1 ? "s" : ""} sur {totalValidationSlots}
          </div>
        )}

        {/* Finish button — AMRAP mode */}
        {isAmrap && (
          <Button
            size="lg"
            className="w-full text-base sm:text-lg py-6 bg-primary hover:bg-primary/90"
            disabled={amrapRounds === 0}
            onClick={() => setDialogOpen(true)}
          >
            {amrapRounds === 0
              ? "Ajoute au moins 1 tour pour terminer"
              : `Terminer l'AMRAP — ${amrapRounds} tour${amrapRounds > 1 ? "s" : ""} ✓`}
          </Button>
        )}

        {/* Finish button — normal mode */}
        {!isAmrap && allValidated && (
          <Button
            size="lg"
            className="w-full text-base sm:text-lg py-6 bg-primary hover:bg-primary/90"
            onClick={() => openDialogWithChargeCheck()}
          >
            Superset terminé 🎉
          </Button>
        )}

        {!isAmrap && !allValidated && (
          <Button
            size="lg"
            variant="outline"
            className="w-full text-base sm:text-lg py-6"
            onClick={() => {
              const avgRpe = serieValidations.filter(s => s.rpe !== null).map(s => s.rpe!);
              if (avgRpe.length > 0) {
                setComputedAvgRpe(String(Math.round(avgRpe.reduce((a, b) => a + b, 0) / avgRpe.length)));
              }
              openDialogWithChargeCheck();
            }}
          >
            Terminer le superset
          </Button>
        )}
      </div>
    </div>
  );
}
