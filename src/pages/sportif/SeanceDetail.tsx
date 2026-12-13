import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { ArrowLeft, ChevronRight, Play, Square, CheckCircle2, RotateCcw, Pencil, Download, Settings, MessageSquarePlus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { validateSessionMetrics } from "@/lib/sessionMetrics";
import { ExerciseFeedbackDialog } from "@/components/ExerciseFeedbackDialog";
import { CardioFeedbackDialog } from "@/components/CardioFeedbackDialog";
import { SessionCompletionDialog } from "@/components/SessionCompletionDialog";
import { CelebrationOverlay } from "@/components/CelebrationOverlay";
import { SessionGuidedPlayer } from "@/components/SessionGuidedPlayer";
import { FloatingSessionTimer } from "@/components/FloatingSessionTimer";
import { AthleteFatigueAlert } from "@/components/AthleteFatigueAlert";
import { NewRequestDialog } from "@/components/NewRequestDialog";
import {
  formatCardioTime,
  formatCardioDistance,
  stepDistanceMeters,
  calculatePace,
  calculateCardioSessionDuration,
  formatCardioSessionDuration,
  calculateCardioMetrics,
  formatPaceFromDecimal,
  parsePaceToDecimal,
} from "@/lib/cardioCalculations";
import { CardioData } from "@/components/CardioStepBuilder";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useWakeLock } from "@/hooks/useWakeLock";
import { exportSessionToPdf } from "@/lib/sessionPdfExport";
import { EditSessionDialog } from "@/components/EditSessionDialog";
import { EditExerciseFeedbackDialog } from "@/components/EditExerciseFeedbackDialog";
import { HeartRateZonesBar } from "@/components/HeartRateZonesBar";
import { AthleteAddExerciseButton } from "@/components/AthleteAddExerciseButton";
import { formatDurationSec } from "@/lib/formatDuration";

export default function SeanceDetail() {
  // Keep screen on during workout
  useWakeLock(true);
  const { weekId, sessionId } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [session, setSession] = useState<any>(null);
  const [requestOpen, setRequestOpen] = useState(false);
  const [exercises, setExercises] = useState<any[]>([]);
  const [rawExercises, setRawExercises] = useState<any[]>([]);
  const [guidedSessionOpen, setGuidedSessionOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sessionStartTime, setSessionStartTime] = useState<number | null>(null);
  const [sessionDuration, setSessionDuration] = useState<number>(0);
  const [isSessionActive, setIsSessionActive] = useState(false);
  const [startPrompt, setStartPrompt] = useState<null | (() => void)>(null);
  const [finishPrompt, setFinishPrompt] = useState(false);
  const [timerInterval, setTimerInterval] = useState<ReturnType<typeof setInterval> | null>(null);
  const [feedbackDialogOpen, setFeedbackDialogOpen] = useState(false);
  const [cardioFeedbackDialogOpen, setCardioFeedbackDialogOpen] = useState(false);
  const [selectedCardioExercise, setSelectedCardioExercise] = useState<any>(null);
  const [showCelebration, setShowCelebration] = useState(false);
  const [celebrationMessage, setCelebrationMessage] = useState<string>("");
  const [cardioIntentOpen, setCardioIntentOpen] = useState(false);
  const [finishConfirm, setFinishConfirm] = useState(false);
  const [notDoneConfirm, setNotDoneConfirm] = useState(false);
  const [athleteVma, setAthleteVma] = useState<number | null>(null);
  const [athleteFcMax, setAthleteFcMax] = useState<number | null>(null);
  const [athleteFcRepos, setAthleteFcRepos] = useState<number | null>(null);
  const [athleteFtp, setAthleteFtp] = useState<number | null>(null);
  const [canAddExercises, setCanAddExercises] = useState(false);
  
  // États pour l'édition des feedbacks
  const [editFeedbackDialogOpen, setEditFeedbackDialogOpen] = useState(false);
  const [editingExercise, setEditingExercise] = useState<any>(null);
  
  // État pour le dialog de validation de séance
  const [completionDialogOpen, setCompletionDialogOpen] = useState(false);
  // Empêche la réouverture automatique de la modale après que l'athlète l'a fermée
  const [completionAutoOpened, setCompletionAutoOpened] = useState(false);
  
  // État pour le dialog de modification de séance
  const [editSessionDialogOpen, setEditSessionDialogOpen] = useState(false);
  
  // Date choisie pour la validation cardio (stockée lors du feedback)
  const [cardioSessionDate, setCardioSessionDate] = useState<Date | null>(null);

  // Charger la VMA de l'athlète
  useEffect(() => {
    const loadVma = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        const { data } = await supabase.from("user_profiles").select("vma, fc_max, fc_repos, ftp, allow_athlete_add_exercises").eq("id", user.id).single();
        if (data?.vma) setAthleteVma(data.vma);
        if (data?.fc_max) setAthleteFcMax(data.fc_max);
        if (data?.fc_repos) setAthleteFcRepos(data.fc_repos);
        if ((data as any)?.ftp) setAthleteFtp((data as any).ftp);
        setCanAddExercises(!!(data as any)?.allow_athlete_add_exercises);
      }
    };
    loadVma();
  }, []);

  // --- Restaurer l'état du timer depuis localStorage ---
  useEffect(() => {
    const savedTimer = localStorage.getItem(`session_timer_${sessionId}`);
    if (savedTimer) {
      const { startTime, isActive } = JSON.parse(savedTimer);
      if (isActive) {
        setSessionStartTime(startTime);
        setIsSessionActive(true);

        // Recalcule le temps écoulé depuis le début réel
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        setSessionDuration(elapsed);

        // Relance le timer
        const interval = setInterval(() => {
          const currentElapsed = Math.floor((Date.now() - startTime) / 1000);
          setSessionDuration(currentElapsed);

          // Arrêt automatique après 2 heures (7200 secondes)
          if (currentElapsed >= 7200) {
            clearInterval(interval);
            setTimerInterval(null);
            setIsSessionActive(false);
            localStorage.removeItem(`session_timer_${sessionId}`);

            // Enregistrer dans la base
            supabase
              .from("training_sessions")
              .update({
                duration_minutes: 120,
                completed_at: new Date().toISOString(),
              })
              .eq("id", sessionId)
              .then(() => {
                toast({
                  title: "Séance terminée automatiquement",
                  description: "La séance a duré 2 heures et a été arrêtée automatiquement.",
                });
              });
          }
        }, 1000);
        setTimerInterval(interval);
      }
    }
  }, [sessionId]);

  useEffect(() => {
    loadSessionDetail();
    
    // Recharger les données quand la page redevient visible (après modification par le coach)
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        loadSessionDetail();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [sessionId]);

  useEffect(() => {
    return () => {
      if (timerInterval) {
        clearInterval(timerInterval);
      }
    };
  }, [timerInterval]);

  // Signature des retours de l'athlète : change dès qu'un RPE est ajouté ou modifié.
  // Sert à ne rouvrir la validation QUE s'il y a une réelle modification (pas
  // simplement en revenant consulter ses retours).
  const feedbackSignature = () => {
    const parts: string[] = [];
    exercises.forEach((item: any) => {
      if (item?.isSuperset) {
        (item.exercises || []).forEach((ex: any) => parts.push(`${ex.id}:${ex.sportif_rpe ?? ""}`));
      } else if (item) {
        parts.push(`${item.id}:${item.sportif_rpe ?? ""}`);
      }
    });
    return parts.join("|");
  };
  const completionSigKey = `session_completion_sig_${sessionId}`;

  // Arrêter automatiquement le timer de séance quand tous les exercices sont validés
  // Fonctionne pour tous les types de séances (renfo, cardio, recup)
  useEffect(() => {
    // Ne pas déclencher si la séance est déjà complétée ou si le dialog est déjà ouvert
    if (session?.completed_at || completionDialogOpen) return;

    const allExercisesCompleted = exercises.length > 0 && exercises.every(isExerciseCompleted);

    // Réarmer le déclencheur si la séance n'est plus complète (l'athlète a modifié un retour)
    if (!allExercisesCompleted) {
      if (completionAutoOpened) setCompletionAutoOpened(false);
      return;
    }

    // Ne déclencher l'ouverture automatique qu'une seule fois : sinon, fermer la
    // modale (croix / Annuler) la rouvrirait instantanément.
    if (completionAutoOpened) return;

    // Ne PAS rouvrir automatiquement si l'athlète revient simplement consulter ses
    // retours sans rien modifier : on ne rouvre que si la signature des retours a
    // changé depuis le dernier passage (= une vraie modification).
    const currentSig = feedbackSignature();
    let storedSig: string | null = null;
    try { storedSig = localStorage.getItem(completionSigKey); } catch { /* ignore */ }
    if (storedSig !== null && storedSig === currentSig) {
      setCompletionAutoOpened(true);
      return;
    }

    // Pour les séances cardio: auto-compléter quand tous les exercices sont terminés (pas besoin de timer)
    const isCardio = session?.session_type === 'course' || session?.session_type === 'velo' || session?.session_type === 'natation' || exercises.some((ex: any) => ex.cardio_sport === 'course' || ex.cardio_sport === 'velo' || ex.cardio_sport === 'natation');

    setCompletionAutoOpened(true);
    if (isCardio) {
      // Pour cardio: auto-valider la séance directement
      handleAutoCompleteCardioSession();
    } else {
      // Pour renfo/recup: toujours ouvrir le dialog de validation (avec ou sans timer)
      setCompletionDialogOpen(true);
    }
  }, [exercises, isSessionActive, session, completionDialogOpen, completionAutoOpened]);

  // Auto-complétion pour les séances cardio
  const handleAutoCompleteCardioSession = async () => {
    // Vérifier que la séance n'est pas déjà complétée
    if (session?.completed_at) return;
    
    // Utiliser la date choisie dans le CardioFeedbackDialog, ou la date actuelle par défaut
    const completionDate = cardioSessionDate || new Date();
    
    // Récupérer le RPE de l'exercice cardio pour le mettre sur la session parente
    // Chercher le RPE dans les exercices (sportif_rpe du premier exercice cardio validé)
    const cardioExerciseWithRpe = exercises.find((ex: any) => 
      (ex.cardio_sport === 'course' || ex.cardio_sport === 'velo' || ex.cardio_sport === 'natation') && 
      ex.sportif_rpe !== null
    );
    
    const sessionRpe = cardioExerciseWithRpe?.sportif_rpe || null;
    
    // Construire les données de mise à jour
    const updateData: { completed_at: string; session_rpe?: number } = {
      completed_at: completionDate.toISOString(),
    };
    
    // Ajouter le session_rpe si on l'a trouvé
    if (sessionRpe !== null) {
      updateData.session_rpe = sessionRpe;
    }
    
    const { error } = await supabase
      .from("training_sessions")
      .update(updateData)
      .eq("id", sessionId);

    if (error) {
      console.error("Erreur lors de la validation auto de la séance cardio:", error);
      return;
    }

    onSessionValidated();
    setShowCelebration(true);
  };

  // --- Sauvegarder le timer dans localStorage ---
  useEffect(() => {
    if (isSessionActive && sessionStartTime) {
      localStorage.setItem(
        `session_timer_${sessionId}`,
        JSON.stringify({
          startTime: sessionStartTime,
          isActive: isSessionActive,
        }),
      );
    }
  }, [sessionStartTime, isSessionActive, sessionId]);

  // Fonction helper pour vérifier si un exercice est complété
  const isExerciseCompleted = (item: any) => {
    if (!item) return false;
    if (item.isSuperset) {
      const subs = Array.isArray(item.exercises) ? item.exercises : [];
      if (subs.length === 0) return false;
      // fait OU passé (skipped) volontairement
      return subs.every((ex: any) => ex && ((ex.sportif_rpe !== null && ex.sportif_rpe !== undefined) || ex.skipped === true));
    }
    return (item.sportif_rpe !== null && item.sportif_rpe !== undefined) || item.skipped === true;
  };

  // L'exercice a-t-il été explicitement passé (non fait) ?
  const isExerciseSkipped = (item: any) => {
    if (!item) return false;
    if (item.isSuperset) {
      const subs = Array.isArray(item.exercises) ? item.exercises : [];
      return subs.length > 0 && subs.every((ex: any) => ex?.skipped === true) && subs.every((ex: any) => ex?.sportif_rpe == null);
    }
    return item.skipped === true && item.sportif_rpe == null;
  };

  // Annuler « je ne fais pas cet exercice » (repasser un exo en à-faire)
  const toggleSkipExercise = async (item: any, skip: boolean) => {
    const ids: string[] = item.isSuperset
      ? (item.exercises || []).map((ex: any) => ex.id)
      : [item.id];
    const { error } = await supabase.from("session_exercises").update({ skipped: skip }).in("id", ids);
    if (error) { console.error("skip:", error); toast({ title: "Erreur", description: "Action impossible", variant: "destructive" }); return; }
    await loadSessionDetail();
  };

  // L'athlète déclare ne pas avoir fait la séance
  const markSessionNotDone = async () => {
    setNotDoneConfirm(false);
    if (timerInterval) { clearInterval(timerInterval); setTimerInterval(null); }
    setIsSessionActive(false);
    try { localStorage.removeItem(`session_timer_${sessionId}`); } catch { /* ignore */ }
    const { error } = await supabase
      .from("training_sessions")
      .update({ skipped: true, skipped_at: new Date().toISOString(), completed_at: null })
      .eq("id", sessionId);
    if (error) { console.error(error); toast({ title: "Erreur", description: "Action impossible", variant: "destructive" }); return; }
    cancelValidationReminder();
    toast({ title: "Noté", description: "Séance marquée comme non faite. Ton coach le verra." });
    navigate("/sportif/seances");
  };

  const unmarkSessionNotDone = async () => {
    const { error } = await supabase
      .from("training_sessions")
      .update({ skipped: false, skipped_at: null })
      .eq("id", sessionId);
    if (error) { console.error(error); toast({ title: "Erreur", description: "Action impossible", variant: "destructive" }); return; }
    await loadSessionDetail();
  };

  // Finir la séance : arrête le chrono, marque les exos non validés « non fait », ouvre la validation
  const finishSessionNow = async () => {
    setFinishConfirm(false);
    // Arrêter le chrono de séance (fige la durée écoulée)
    if (timerInterval) { clearInterval(timerInterval); setTimerInterval(null); }
    setIsSessionActive(false);
    const incompleteIds: string[] = [];
    exercises.forEach((item: any) => {
      if (item.isSuperset) {
        (item.exercises || []).forEach((ex: any) => { if (ex.sportif_rpe == null && !ex.skipped) incompleteIds.push(ex.id); });
      } else if (item.sportif_rpe == null && !item.skipped) {
        incompleteIds.push(item.id);
      }
    });
    if (incompleteIds.length > 0) {
      const { error } = await supabase.from("session_exercises").update({ skipped: true }).in("id", incompleteIds);
      if (error) { console.error("finish skip:", error); toast({ title: "Erreur", description: "Impossible de finir la séance", variant: "destructive" }); return; }
      await loadSessionDetail();
    }
    // Ouvre la validation finale (RPE global + durée)
    setCompletionAutoOpened(true);
    setCompletionDialogOpen(true);
  };

  // Récupère l'ordre d'un item de manière défensive (évite les crashs sur supersets vides)
  const getItemOrder = (item: any): number => {
    if (!item) return 0;
    if (item.isSuperset) {
      const first = Array.isArray(item.exercises) ? item.exercises[0] : null;
      return first?.exercise_order ?? 0;
    }
    return item?.exercise_order ?? 0;
  };

  // Fonction pour trier les exercices
  const getSortedExercises = (exercisesList: any[]) => {
    const safeList = Array.isArray(exercisesList) ? exercisesList.filter(Boolean) : [];
    const allCompleted = safeList.every(isExerciseCompleted);
    if (allCompleted) {
      return [...safeList].sort((a: any, b: any) => getItemOrder(a) - getItemOrder(b));
    }
    // Les exercices validés descendent en bas, mais gardent leur numéro (basé sur l'ordre d'origine)
    return [...safeList].sort((a: any, b: any) => {
      const aCompleted = isExerciseCompleted(a);
      const bCompleted = isExerciseCompleted(b);
      if (aCompleted !== bCompleted) return aCompleted ? 1 : -1;
      return getItemOrder(a) - getItemOrder(b);
    });
  };

  const loadSessionDetail = async () => {
    setLoading(true);

    const { data: sessionData, error: sessionError } = await supabase
      .from("training_sessions")
      .select(
        `
        *,
        session_exercises (*)
      `,
      )
      .eq("id", sessionId)
      .maybeSingle();

    if (sessionError || !sessionData) {
      console.error("Erreur lors du chargement de la séance:", sessionError);
      setLoading(false);
      return;
    }

    setSession(sessionData);

    // Regrouper les exercices par superset
    const exData = sessionData.session_exercises || [];
    const grouped: any[] = [];
    const processedGroups = new Set<string>();

    exData.forEach((exercise: any) => {
      if (exercise.super_set_group && !processedGroups.has(exercise.super_set_group)) {
        // C'est un superset
        processedGroups.add(exercise.super_set_group);
        const supersetExercises = exData.filter((ex: any) => ex.super_set_group === exercise.super_set_group);
        grouped.push({
          isSuperset: true,
          super_set_group: exercise.super_set_group,
          exercises: supersetExercises.sort((a: any, b: any) => a.exercise_order - b.exercise_order),
        });
      } else if (!exercise.super_set_group) {
        // Exercice classique
        grouped.push(exercise);
      }
    });

    const sorted = grouped.sort((a: any, b: any) => {
      const orderA = a.isSuperset ? (a.exercises?.[0]?.exercise_order ?? 0) : (a.exercise_order ?? 0);
      const orderB = b.isSuperset ? (b.exercises?.[0]?.exercise_order ?? 0) : (b.exercise_order ?? 0);
      return orderA - orderB;
    });

    setExercises(sorted);
    setRawExercises([...exData].sort((a: any, b: any) => (a.exercise_order ?? 0) - (b.exercise_order ?? 0)));
    setLoading(false);
  };

  // Ouverture d'un exercice : si la séance n'est pas encore démarrée, on demande d'abord
  const openExercise = (go: () => void) => {
    // Séances cardio : pas de chrono → on ouvre directement sans demander de démarrer
    const cardio = session?.session_type === 'course' || session?.session_type === 'velo' || session?.session_type === 'natation'
      || exercises.some((ex: any) => ex.cardio_sport === 'course' || ex.cardio_sport === 'velo' || ex.cardio_sport === 'natation');
    if (cardio) {
      go();
      return;
    }
    if (!isSessionActive && !allCompleted) {
      setStartPrompt(() => go);
    } else {
      go();
    }
  };

  // Estimation de la durée de la séance (minutes) pour caler le rappel de validation
  const estimateSessionMinutes = (): number => {
    const manual = (session as any)?.manual_duration_minutes;
    if (manual && manual > 0) return manual;
    const cardio = session?.session_type === 'course' || session?.session_type === 'velo' || session?.session_type === 'natation'
      || exercises.some((ex: any) => ex.cardio_sport);
    if (cardio) {
      let total = 0;
      for (const ex of exercises) {
        const cData = (ex as any).cardio_content;
        if (cData) { try { total += calculateCardioSessionDuration(cData, athleteVma) || 0; } catch { /* ignore */ } }
      }
      const mins = Math.round(total / 60);
      return mins >= 5 ? mins : 45; // fallback cardio
    }
    // Renfo : ~ nb exercices × 8 min, borné
    const n = exercises.length || 4;
    return Math.min(90, Math.max(30, n * 8));
  };

  // Programme un rappel push de validation (durée estimée + marge)
  const scheduleValidationReminder = async () => {
    if (!sessionId || !session) return;
    const isCardio = session.session_type === 'course' || session.session_type === 'velo' || session.session_type === 'natation'
      || exercises.some((ex: any) => ex.cardio_sport);
    const margin = isCardio ? 10 : 30;
    const delay = estimateSessionMinutes() + margin;
    try {
      await supabase.rpc("schedule_validation_reminder", {
        p_session_id: sessionId,
        p_session_name: session.name ?? "",
        p_delay_minutes: delay,
        p_url: `/sportif/seance/${weekId}/${sessionId}`,
      } as any);
    } catch (e) { console.error("schedule_validation_reminder:", e); }
  };

  const cancelValidationReminder = async () => {
    if (!sessionId) return;
    try { await supabase.rpc("cancel_validation_reminder", { p_session_id: sessionId } as any); }
    catch (e) { console.error("cancel_validation_reminder:", e); }
  };

  // Nombre de séances validées cette semaine (pour le streak de célébration)
  const computeWeeklyStreak = async (): Promise<number> => {
    const now = new Date();
    const day = (now.getDay() + 6) % 7; // lundi = 0
    const monday = new Date(now); monday.setDate(now.getDate() - day); monday.setHours(0, 0, 0, 0);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return 0;
      const { count } = await supabase
        .from("training_sessions")
        .select("id", { count: "exact", head: true })
        .eq("athlete_id", user.id)
        .not("completed_at", "is", null)
        .gte("completed_at", monday.toISOString());
      return count ?? 0;
    } catch { return 0; }
  };

  // À appeler quand la séance vient d'être validée : annule le rappel + prépare le streak
  const onSessionValidated = async () => {
    cancelValidationReminder();
    const streak = await computeWeeklyStreak();
    setCelebrationMessage(streak > 0 ? `${streak} séance${streak > 1 ? "s" : ""} validée${streak > 1 ? "s" : ""} cette semaine 🔥` : (session?.name || ""));
  };

  // Séance cardio : pas de chrono → on demande à l'arrivée si l'athlète la commence,
  // pour programmer le rappel de validation.
  useEffect(() => {
    if (!session || !sessionId) return;
    if ((session as any).completed_at) return;
    const isCardio = session.session_type === 'course' || session.session_type === 'velo' || session.session_type === 'natation'
      || exercises.some((ex: any) => ex.cardio_sport);
    if (!isCardio) return;
    let asked = false;
    try { asked = !!localStorage.getItem(`cardio_intent_${sessionId}`); } catch { /* ignore */ }
    if (!asked) setCardioIntentOpen(true);
  }, [session, sessionId, exercises]);

  const startSession = () => {
    scheduleValidationReminder();
    const startTime = Date.now();
    setSessionStartTime(startTime);
    setIsSessionActive(true);
    setSessionDuration(0);

    // Sauvegarder dans localStorage
    localStorage.setItem(`session_timer_${sessionId}`, JSON.stringify({ startTime, isActive: true }));

    // Démarrer le timer avec recalcul basé sur timestamp
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime) / 1000);
      setSessionDuration(elapsed);

      // Arrêt automatique après 2 heures (7200 secondes)
      if (elapsed >= 7200) {
        clearInterval(interval);
        setTimerInterval(null);
        setIsSessionActive(false);
        localStorage.removeItem(`session_timer_${sessionId}`);

        // Enregistrer dans la base
        supabase
          .from("training_sessions")
          .update({
            duration_minutes: 120,
            completed_at: new Date().toISOString(),
          })
          .eq("id", sessionId)
          .then(() => {
            toast({
              title: "Séance terminée automatiquement",
              description: "La séance a duré 2 heures et a été arrêtée automatiquement.",
            });
          });
      }
    }, 1000);
    setTimerInterval(interval);
  };

  // Ouvre le dialog de validation
  const requestEndSession = () => {
    setCompletionDialogOpen(true);
  };

  // Annule le chrono en cours (sans enregistrer)
  const cancelSession = () => {
    if (timerInterval) clearInterval(timerInterval);
    setTimerInterval(null);
    setIsSessionActive(false);
    setSessionStartTime(null);
    setSessionDuration(0);
    localStorage.removeItem(`session_timer_${sessionId}`);
  };

  // Validation finale avec date et RPE
  const handleSessionCompletion = async (data: { date: Date; rpe: number; comment: string; durationMinutes: number; garminLink?: string }) => {
    if (timerInterval) {
      clearInterval(timerInterval);
    }

    setTimerInterval(null);
    setIsSessionActive(false);

    // Nettoyer le localStorage
    localStorage.removeItem(`session_timer_${sessionId}`);

    // Vérifier si TOUS les exercices sont terminés
    const allExercisesCompleted = exercises.every(isExerciseCompleted);

    // Si tous ne sont pas terminés, marquer les exercices non faits comme "skipped"
    if (!allExercisesCompleted) {
      const incompleteExerciseIds: string[] = [];
      
      exercises.forEach((item: any) => {
        if (item.isSuperset) {
          item.exercises.forEach((ex: any) => {
            if (ex.sportif_rpe === null) {
              incompleteExerciseIds.push(ex.id);
            }
          });
        } else {
          if (item.sportif_rpe === null) {
            incompleteExerciseIds.push(item.id);
          }
        }
      });

      // Marquer ces exercices comme skipped
      if (incompleteExerciseIds.length > 0) {
        const { error: skipError } = await supabase
          .from("session_exercises")
          .update({ skipped: true })
          .in("id", incompleteExerciseIds);

        if (skipError) {
          console.error("Erreur lors du marquage des exercices non faits:", skipError);
          toast({ title: "Attention", description: "Certains exercices non faits n'ont pas pu être marqués.", variant: "destructive" });
          // On continue quand même pour sauvegarder la complétion de la séance
        }
      }
    }

    // RPE global = moyenne des RPE des exercices réellement faits (hors passés).
    // Lu FRAIS depuis la DB (l'état local peut être périmé juste après le mode guidé).
    const rpeVals: number[] = [];
    try {
      const { data: freshEx } = await supabase
        .from("session_exercises")
        .select("sportif_rpe, skipped")
        .eq("session_id", sessionId);
      (freshEx || []).forEach((ex: any) => {
        if (ex.sportif_rpe != null && !ex.skipped) rpeVals.push(Number(ex.sportif_rpe));
      });
    } catch { /* ignore */ }
    const avgRpe = rpeVals.length > 0
      ? Math.round(rpeVals.reduce((a, b) => a + b, 0) / rpeVals.length)
      : (data.rpe || null);

    // Sauvegarder la séance avec la date choisie, la durée et le RPE global
    const { error } = await supabase
      .from("training_sessions")
      .update({
        duration_minutes: data.durationMinutes,
        completed_at: data.date.toISOString(),
        session_rpe: avgRpe,
        session_comment: data.comment || null,
        garmin_link: data.garminLink?.trim() || null,
      })
      .eq("id", sessionId);

    if (error) {
      console.error("Erreur lors de l'enregistrement de la durée:", error);
      toast({
        title: "Erreur",
        description: "Impossible d'enregistrer la séance",
        variant: "destructive",
      });
      return;
    }

    setCompletionDialogOpen(false);

    if (allExercisesCompleted) {
      onSessionValidated();
      setShowCelebration(true);
    } else {
      toast({
        title: "Séance terminée",
        description: `Durée: ${formatDuration(sessionDuration)}`,
      });
      navigate("/sportif/seances");
    }
  };

  const rememberCompletionSignature = () => {
    try { localStorage.setItem(completionSigKey, feedbackSignature()); } catch { /* ignore */ }
  };

  const handleCancelCompletion = () => {
    // Mémoriser l'état actuel des retours : tant que rien ne change, on ne rouvrira pas.
    rememberCompletionSignature();
    setCompletionDialogOpen(false);
  };

  const formatDuration = (seconds: number) => {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;

    if (hours > 0) {
      return `${hours}h ${minutes.toString().padStart(2, "0")}min`;
    }
    return `${minutes}:${secs.toString().padStart(2, "0")}`;
  };

  const handleCelebrationComplete = () => {
    setShowCelebration(false);
    toast({
      title: "Bravo !",
      description: "Séance complétée avec succès !",
    });
    navigate("/sportif/seances");
  };

  const handleCardioClick = (exercise: any) => {
    setSelectedCardioExercise(exercise);
    setCardioFeedbackDialogOpen(true);
  };

  const handleCardioFeedback = async (data: {
    rpe: string;
    comment: string;
    date: Date;
    garminLink?: string;
    actualDistance?: number;
    actualDuration?: number;
    actualPace?: string;
    actualAvgHeartRate?: number;
  }) => {
    if (!selectedCardioExercise) return;

    const { rpe, comment, actualDistance, actualDuration, actualPace, actualAvgHeartRate } = data;

    // Validation obligatoire du RPE pour les séances cardio
    if (!rpe || rpe.trim() === '') {
      toast({
        title: "RPE obligatoire",
        description: "Merci de remplir un RPE pour valider l'exercice",
        variant: "destructive",
      });
      return;
    }

    const rpeNumber = Number(rpe);
    
    // Vérifier si c'est un nombre valide
    if (isNaN(rpeNumber)) {
      toast({
        title: "RPE invalide",
        description: "Le RPE doit être un chiffre entre 1 et 10 (pas de lettres ou caractères spéciaux)",
        variant: "destructive",
      });
      return;
    }

    // Vérifier si c'est un nombre entier (pas de décimales)
    if (!Number.isInteger(rpeNumber)) {
      toast({
        title: "RPE invalide",
        description: "Le RPE doit être un chiffre rond entre 1 et 10 (pas de virgule : 5.5, 7.2, etc.)",
        variant: "destructive",
      });
      return;
    }

    // Vérifier la plage
    if (rpeNumber < 1 || rpeNumber > 10) {
      toast({
        title: "RPE invalide",
        description: "Le RPE doit être un chiffre entre 1 et 10 uniquement",
        variant: "destructive",
      });
      return;
    }

    // Garde-fou anti-saisie aberrante (distance/durée)
    const metricsError = validateSessionMetrics({
      distanceKm: actualDistance ?? null,
      durationMin: actualDuration ?? null,
    });
    if (metricsError) {
      toast({ title: "Valeur invalide", description: metricsError, variant: "destructive" });
      return;
    }

    const updateData: any = {
      sportif_rpe: rpeNumber,
      sportif_comment: comment || null,
      sportif_feedback_at: new Date().toISOString(),
    };

    // Ajouter les données optionnelles si présentes
    if (actualDistance !== undefined) {
      updateData.actual_distance_km = actualDistance;
    }
    if (actualDuration !== undefined) {
      updateData.actual_duration_minutes = actualDuration;
    }
    if (actualPace !== undefined) {
      updateData.actual_pace_min_per_km = actualPace;
    }
    if (actualAvgHeartRate !== undefined) {
      updateData.actual_avg_heart_rate = actualAvgHeartRate;
    }

    const { error } = await supabase
      .from("session_exercises")
      .update(updateData)
      .eq("id", selectedCardioExercise.id);

    if (error) {
      toast({
        title: "Erreur",
        description: "Impossible d'enregistrer ton retour",
        variant: "destructive",
      });
      return;
    }

    // Lien Garmin déposé par l'athlète → enregistré sur la séance
    if (data.garminLink !== undefined && sessionId) {
      await supabase
        .from("training_sessions")
        .update({ garmin_link: data.garminLink.trim() || null })
        .eq("id", sessionId);
    }

    toast({
      title: "Exercice validé",
      description: "Ton retour a été enregistré",
    });

    // Stocker la date choisie pour l'utiliser lors de l'auto-complétion de la séance
    setCardioSessionDate(data.date);
    
    setCardioFeedbackDialogOpen(false);
    setSelectedCardioExercise(null);
    
    // Recharger les exercices pour voir la mise à jour
    await loadSessionDetail();
    
    // Vérifier si tous les exercices sont maintenant complétés
    // Le useEffect s'occupera d'ouvrir le dialog de complétion si nécessaire
  };

  const handleCancelCardioFeedback = () => {
    setCardioFeedbackDialogOpen(false);
    setSelectedCardioExercise(null);
  };

  // Fonction pour ouvrir l'édition d'un feedback
  const handleOpenEditFeedback = (exercise: any, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setEditingExercise(exercise);
    setEditFeedbackDialogOpen(true);
  };

  const handleInvalidateSession = async () => {
    // Récupérer tous les IDs des exercices de la séance
    const exerciseIds = exercises.flatMap((item: any) => {
      if (item.isSuperset) {
        return item.exercises.map((ex: any) => ex.id);
      }
      return [item.id];
    });

    // Réinitialiser tous les feedbacks des exercices à null (comme si jamais faits)
    const { error: exerciseError } = await supabase
      .from("session_exercises")
      .update({
        sportif_rpe: null,
        sportif_comment: null,
        sportif_feedback_at: null,
        skipped: false,
        actual_distance_km: null,
        actual_duration_minutes: null,
        actual_pace_min_per_km: null,
        actual_avg_heart_rate: null,
      })
      .in("id", exerciseIds);

    if (exerciseError) {
      toast({
        title: "Erreur",
        description: "Impossible de réinitialiser les exercices de la séance",
        variant: "destructive",
      });
      return;
    }

    // Réinitialiser la séance (supprimer completed_at pour qu'elle redevienne "à faire")
    const { error: sessionError } = await supabase
      .from("training_sessions")
      .update({
        completed_at: null,
        session_rpe: null,
        session_comment: null,
        duration_minutes: null,
      })
      .eq("id", sessionId);

    if (sessionError) {
      toast({
        title: "Erreur",
        description: "Impossible de réinitialiser la séance",
        variant: "destructive",
      });
      return;
    }

    // Réinitialiser la date cardio stockée
    setCardioSessionDate(null);

    toast({
      title: "Séance réinitialisée",
      description: "La séance a été remise à zéro et est à nouveau disponible",
    });

    // Retourner à la liste des séances pour voir la séance réinitialisée
    navigate("/sportif/seances");
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <p className="text-muted-foreground">Chargement...</p>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen p-4">
        <Button variant="ghost" onClick={() => navigate("/sportif/seances")}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Retour
        </Button>
        <p className="text-center text-muted-foreground mt-8">Séance introuvable</p>
      </div>
    );
  }

  // Check if all exercises are completed
  const allCompleted = exercises.every(isExerciseCompleted);

  // Trier les exercices en fonction de leur état de complétion
  const sortedExercises = getSortedExercises(exercises);

  // Vérifier si c'est une séance cardio (course, vélo, natation)
  const isCardioSession = session.session_type === 'course' || session.session_type === 'velo' || session.session_type === 'natation' || exercises.some((ex: any) => ex.cardio_sport === 'course' || ex.cardio_sport === 'velo' || ex.cardio_sport === 'natation');
  
  // Vérifier si c'est une séance de récup/mobilité
  const isRecupMobilitySession = session.session_type === 'recup';
  
  // Déterminer le type de session pour le dialog de complétion
  const getSessionType = (): "renfo" | "cardio" | "recup" => {
    if (isRecupMobilitySession) return "recup";
    if (isCardioSession) return "cardio";
    return "renfo";
  };

  return (
    <div className="min-h-screen bg-background pb-20">
      {!isCardioSession && <FloatingSessionTimer sessionId={sessionId!} onClick={() => setFinishPrompt(true)} />}

      {/* Clic sur le chrono : demander si la séance est terminée */}
      <AlertDialog open={finishPrompt} onOpenChange={setFinishPrompt}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Séance terminée ?</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col gap-2">
            <AlertDialogAction className="w-full mt-0 h-12 text-base font-semibold" onClick={() => { setFinishPrompt(false); requestEndSession(); }}>
              Oui, terminer
            </AlertDialogAction>
            <Button
              variant="outline"
              className="w-full text-destructive border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
              onClick={() => { setFinishPrompt(false); cancelSession(); }}
            >
              Annuler le chrono
            </Button>
            <AlertDialogCancel className="w-full mt-0">Fermer</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation « Je n'ai pas fait cette séance » */}
      <AlertDialog open={notDoneConfirm} onOpenChange={setNotDoneConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Tu n'as pas fait cette séance ?</AlertDialogTitle>
            <AlertDialogDescription>
              Elle sera marquée comme <strong>non faite</strong> et ton coach le verra. Tu pourras revenir en arrière si besoin.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={markSessionNotDone} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Oui, je ne l'ai pas faite
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation « Finir la séance » */}
      <AlertDialog open={finishConfirm} onOpenChange={setFinishConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Finir la séance ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le chrono s'arrête et les exercices non faits seront marqués comme « non fait ». Tu passeras ensuite au ressenti de la séance.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Continuer la séance</AlertDialogCancel>
            <AlertDialogAction onClick={finishSessionNow}>
              Finir la séance
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Intention de départ (cardio) → programme le rappel de validation */}
      <AlertDialog open={cardioIntentOpen} onOpenChange={setCardioIntentOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Tu commences cette séance maintenant ?</AlertDialogTitle>
            <AlertDialogDescription>
              Si oui, je te programme un petit rappel pour penser à la <strong>valider</strong> une fois terminée — pour qu'elle soit bien enregistrée 💪
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => { try { localStorage.setItem(`cardio_intent_${sessionId}`, "later"); } catch {} setCardioIntentOpen(false); }}>
              Plus tard
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => { try { localStorage.setItem(`cardio_intent_${sessionId}`, "yes"); } catch {} scheduleValidationReminder(); setCardioIntentOpen(false); }}>
              Oui, je commence
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Démarrage de séance au 1er clic sur un exercice */}
      <AlertDialog open={!!startPrompt} onOpenChange={(o) => !o && setStartPrompt(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Tu commences la séance ?</AlertDialogTitle>
            <AlertDialogDescription>
              Le chrono démarre et s'affiche en bas à droite. Tu pourras la terminer quand tu veux.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => { const go = startPrompt; setStartPrompt(null); go && go(); }}>
              Juste regarder
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => { const go = startPrompt; setStartPrompt(null); startSession(); go && go(); }}>
              Oui, c'est parti !
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <CelebrationOverlay
        show={showCelebration}
        message={celebrationMessage || session?.name || ""}
        onComplete={handleCelebrationComplete}
        type="session"
      />

      <div className="sticky top-0 z-10 bg-background border-b py-2 px-4 flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={() => navigate("/sportif/seances")}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Retour
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => exportSessionToPdf(session, athleteVma)}
          title="Télécharger la séance en PDF"
        >
          <Download className="h-4 w-4 mr-2" />
          <span className="hidden sm:inline">PDF</span>
        </Button>
      </div>

      <div className={`p-3 sm:p-4 space-y-2 `}>
        <AthleteFatigueAlert />

        <div className="flex flex-col items-center gap-1.5 text-center">
          <h1 className="text-xl sm:text-2xl font-extrabold" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>{session.name}</h1>
          {allCompleted && (
            <Badge variant="outline" className="border-green-600 text-green-600 text-[11px]">
              Séance terminée
            </Badge>
          )}
          <button type="button" onClick={() => setRequestOpen(true)}
            className="mt-1.5 inline-flex items-center gap-2 h-9 px-4 rounded-full border border-primary/40 bg-primary/10 text-primary text-sm font-semibold active:scale-[0.98] transition-transform">
            <MessageSquarePlus className="h-4 w-4" /> Demander une modif au coach
          </button>
        </div>
        <NewRequestDialog
          open={requestOpen}
          onOpenChange={setRequestOpen}
          defaultCategory="programmation"
          relatedSessionId={sessionId}
          contextLabel={`Séance : ${session.name}`}
        />

        {guidedSessionOpen && (
          <SessionGuidedPlayer
            exercises={rawExercises}
            sessionId={sessionId}
            baseElapsed={sessionDuration}
            onClose={() => { setGuidedSessionOpen(false); loadSessionDetail(); }}
            onFinish={() => { setGuidedSessionOpen(false); loadSessionDetail(); setCompletionDialogOpen(true); }}
          />
        )}

        {/* Séance marquée non faite par l'athlète */}
        {(session as any)?.skipped && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 flex items-center justify-between gap-2">
            <p className="text-sm">Tu as indiqué <span className="font-semibold">ne pas avoir fait</span> cette séance.</p>
            <Button variant="outline" size="sm" className="h-8 shrink-0" onClick={unmarkSessionNotDone}>
              Finalement je l'ai faite
            </Button>
          </div>
        )}

        {/* Demande du coach : envoyer le lien Garmin/Strava de la sortie */}
        {exercises.some((it: any) => it?.request_activity_link || (Array.isArray(it?.exercises) && it.exercises.some((e: any) => e?.request_activity_link))) && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 flex items-start gap-2">
            <span className="text-base leading-none mt-0.5">🔗</span>
            <p className="text-sm leading-relaxed">
              Ton coach aimerait que tu lui envoies le <span className="font-medium">lien Garmin ou Strava</span> de cette course à la fin de la séance.
            </p>
          </div>
        )}

        {/* Consignes en haut — commentaires du coach pour TOUS les types de séance */}
        {(() => {
          const comments = exercises
            .flatMap((it: any) => {
              if (it?.isSuperset) return (it.exercises || []).map((ex: any) => ({ label: ex?.exercice, text: ex?.commentaire }));
              return [{ label: it?.exercice, text: it?.commentaire }];
            })
            .filter((c: any) => c.text && String(c.text).trim());
          if (comments.length === 0) return null;
          return (
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">📝 Consignes du coach</p>
              {comments.map((c: { label: string; text: string }, i: number) => (
                <div key={i}>
                  {c.label && <p className="text-[10px] font-semibold text-muted-foreground capitalize">{c.label.toLowerCase()}</p>}
                  <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">{c.text}</p>
                </div>
              ))}
            </div>
          );
        })()}

        {/* Mode séance guidée (renfo) — visible séance démarrée ou non */}
        {!allCompleted && !isCardioSession && !isRecupMobilitySession &&
          rawExercises.filter((e: any) => (e?.exercice || "").trim() && !e?.cardio_sport).length > 0 && (
          <Button
            onClick={() => { if (!isSessionActive) startSession(); setGuidedSessionOpen(true); }}
            className="w-full h-12 gap-2 bg-primary text-primary-foreground font-bold"
          >
            <Play className="h-5 w-5" />
            {(() => { try { return localStorage.getItem(`cdo_guided_progress:${sessionId}`) ? "Reprendre la séance guidée" : "Lancer la séance guidée"; } catch { return "Lancer la séance guidée"; } })()}
          </Button>
        )}

        {/* Masquer les boutons pour les séances cardio pures */}
        {!allCompleted && !isCardioSession ? (
          !isSessionActive ? (
            <div className="rounded-xl border border-primary/30 bg-primary/[0.07] px-4 py-3 flex items-center gap-3">
              <Play className="h-5 w-5 text-primary shrink-0" />
              <p className="text-sm font-medium leading-snug">
                Touche un exercice pour <span className="text-primary font-semibold">démarrer la séance</span>.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-muted/30 px-4 py-2.5 flex items-center gap-3">
              <ArrowLeft className="h-4 w-4 text-muted-foreground shrink-0 rotate-[-90deg]" />
              <p className="text-sm leading-snug">
                Enchaîne tes exercices, puis <span className="font-semibold">« Finir la séance »</span> tout en bas.
              </p>
            </div>
          )
        ) : allCompleted && !session?.completed_at && !isCardioSession ? (
          <div className="flex flex-col items-center gap-1.5 py-1">
            <Button
              onClick={() => { setCompletionAutoOpened(true); setCompletionDialogOpen(true); }}
              className="h-11 px-6 gap-2 font-semibold"
            >
              <CheckCircle2 className="h-5 w-5" /> Valider ma séance
            </Button>
            <p className="text-[11px] text-muted-foreground text-center">
              Tu as tout rempli — valide pour marquer ta séance comme faite ✅
            </p>
          </div>
        ) : allCompleted ? (
          <p className="text-xs text-muted-foreground text-center py-1">
            Touche un exercice pour voir ou modifier ce que tu as rempli
          </p>
        ) : null}

        <div className={`grid grid-cols-2 gap-3 `}>
          {sortedExercises.length === 0 ? (
            <Card className="col-span-2">
              <CardContent className="py-8">
                <p className="text-center text-muted-foreground">Aucun exercice pour cette séance</p>
              </CardContent>
            </Card>
          ) : (
            sortedExercises.map((item, index) => {
              if (item.isSuperset) {
                const isCompleted = isExerciseCompleted(item);

                return (
                  <Card
                    key={item.super_set_group}
                    className={`h-full cursor-pointer hover:border-primary transition-colors border-2 ${
                      isCompleted ? "border-green-500/50 bg-green-500/5" : "border-orange-500/50 bg-orange-500/5"
                    }`}
                    onClick={() => openExercise(() => navigate(`/sportif/superset/${sessionId}/${item.super_set_group}`))}
                  >
                    <CardContent className="p-3 sm:p-4 h-full flex flex-col items-center justify-center text-center">
                      <div className="mb-1.5">
                        <div className="text-2xl font-extrabold leading-none flex items-center justify-center gap-1.5 flex-wrap" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>
                          {isCompleted && <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />}
                          <span className={isCompleted ? "text-green-600" : "text-foreground"}>Exercice {exercises.indexOf(item) + 1}</span>
                          <Badge className={`text-[9px] px-1.5 py-0 h-4 ${isCompleted ? "bg-green-600 text-white" : "bg-orange-500 text-white"}`}>SUPERSET</Badge>
                        </div>
                      </div>

                      <p className="text-[13px] font-medium text-muted-foreground/90 mt-2 leading-snug break-words capitalize" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>
                        {item.exercises.map((ex: any) => (ex.exercice || "").toLowerCase()).join(" + ")}
                      </p>
                      {item.exercises.some((ex: any) => ex.commentaire) && (
                        <p className="text-[11px] text-primary/80 italic mt-1">📝 Consignes du coach</p>
                      )}
                      {isCompleted && (
                        <p className="text-[11px] text-muted-foreground mt-1.5">
                          RPE ressenti : <span className="font-semibold text-foreground">{item.exercises.map((ex: any) => ex.sportif_rpe).filter((v: any) => v != null).join(" · ") || "-"}</span>
                        </p>
                      )}
                    </CardContent>
                  </Card>
                );
              } else {
                const skipped = isExerciseSkipped(item);
                const isCompleted = isExerciseCompleted(item) && !skipped;
                const isCardio = item.cardio_sport || item.cardio_content || item.cardio_pace;

                return (
                  <Card
                    key={item.id}
                    className={`relative h-full ${isCardio ? "col-span-2" : ""} cursor-pointer hover:border-primary transition-colors border-2 ${
                      isCompleted ? "border-green-500/50 bg-green-500/5" : skipped ? "border-border bg-muted/20 opacity-70" : ""
                    }`}
                    onClick={() => {
                      const go = isCardio ? () => handleCardioClick(item) : () => navigate(`/sportif/exercice/${item.id}`);
                      if (allCompleted) go(); else openExercise(go);
                    }}
                  >
                    <CardContent className="p-3 sm:p-4 h-full flex flex-col items-center justify-center text-center">
                      <div className="space-y-2 sm:space-y-3 w-full">
                        <div className="flex flex-col items-center gap-1">
                          <div className="w-full">
                            <p className="text-2xl font-extrabold leading-none flex items-center justify-center gap-1.5" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>
                              {isCompleted && <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0" />}
                              <span className={isCompleted ? "text-green-600" : skipped ? "text-muted-foreground line-through" : "text-foreground"}>
                                {isCardio ? ((item.cardio_sport ? item.cardio_sport.charAt(0).toUpperCase() + item.cardio_sport.slice(1) : "Cardio")) : `Exercice ${exercises.indexOf(item) + 1}`}
                              </span>
                            </p>
                            {!isCardio && <p className={`text-[13px] font-medium mt-2 leading-snug break-words capitalize ${skipped ? "text-muted-foreground/60 line-through" : "text-muted-foreground/90"}`} style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>{(item.exercice || "").toLowerCase()}</p>}
                            {!isCardio && item.commentaire && (
                              <p className="text-[11px] text-primary/80 italic mt-1 line-clamp-2 leading-snug">📝 {item.commentaire}</p>
                            )}
                            {!isCardio && skipped && <span className="inline-block mt-1 text-[10px] px-2 py-0.5 rounded-full bg-muted text-muted-foreground font-medium">Non fait (passé)</span>}
                            {!isCardio && skipped && !session?.completed_at && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); toggleSkipExercise(item, false); }}
                                className="block mx-auto mt-2 text-[11px] text-primary hover:underline underline-offset-2"
                              >
                                Finalement je le fais
                              </button>
                            )}
                            {isCardio && (
                              <div className="space-y-3">
                                {item.cardio_content &&
                                  (() => {
                                    try {
                                      const cardioData: CardioData = JSON.parse(item.cardio_content);
                                      const steps = cardioData.steps || [];
                                      const blocks = cardioData.blocks || [];
                                      const estimatedDuration = calculateCardioSessionDuration(cardioData, athleteVma);
                                      const metrics = calculateCardioMetrics(cardioData, athleteVma);

                                      return (
                                        <div className="space-y-2 mt-1">
                                          {(estimatedDuration > 0 || metrics.totalDistanceKm > 0) && (
                                            <p className="text-xs text-muted-foreground">
                                              <span className="font-semibold text-foreground">Prévu</span>
                                              {estimatedDuration > 0 && <> · ⏱ {formatCardioSessionDuration(estimatedDuration)}</>}
                                              {metrics.totalDistanceKm > 0 && <> · {formatCardioDistance(metrics.totalDistanceKm * 1000)}</>}
                                            </p>
                                          )}
                                          {(() => {
                                            const displayedBlocks = new Set();
                                            return steps.map((step: any, stepIndex: number) => {
                                              // Si le step est dans un bloc
                                              if (step.block_id) {
                                                // Si on a déjà affiché ce bloc, on le saute
                                                if (displayedBlocks.has(step.block_id)) {
                                                  return null;
                                                }
                                                
                                                // Sinon, on affiche le bloc entier
                                                displayedBlocks.add(step.block_id);
                                                const block = blocks.find((b: any) => b.id === step.block_id);
                                                if (!block) return null;
                                                
                                                const blockSteps = steps.filter((s: any) => s.block_id === step.block_id);
                                                return (
                                                  <div key={`block-${block.id}`} className="border border-primary/30 rounded-xl p-3 bg-primary/[0.06]">
                                                    <div className="flex items-center gap-2 mb-2.5">
                                                      <span className="inline-flex items-center justify-center h-7 min-w-7 px-2 rounded-lg bg-primary text-primary-foreground font-extrabold text-sm" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>{block.repetitions}×</span>
                                                      <span className="font-bold text-sm text-primary" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>Bloc répété</span>
                                                    </div>
                                                    <div className="space-y-1.5">
                                                      {blockSteps.map((blockStep: any) => {
                                                        const pace = calculatePace(blockStep.vma_percentage, athleteVma);
                                                        return (
                                                          <div
                                                            key={blockStep.id}
                                                            className={`text-[13px] rounded-r-md px-3 py-2 ${blockStep.movement_type === "marche" ? "border-l-[3px] border-blue-400/70 bg-blue-500/5" : blockStep.movement_type === "velo" ? "border-l-[3px] border-cyan-400/70 bg-cyan-500/5" : "border-l-[3px] border-orange-400/70 bg-orange-500/5"}`}
                                                          >
                                                            <div className="flex gap-x-2 gap-y-1 flex-wrap items-center">
                                                              <span className="font-extrabold capitalize text-[15px]" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>
                                                                {blockStep.movement_type}
                                                              </span>
                                                              <span className="text-muted-foreground/50">•</span>
                                                              {blockStep.effort_type === "duration" ? (
                                                                <span className="font-bold text-[15px]">{formatCardioTime(blockStep.duration)}</span>
                                                              ) : (
                                                                <span className="font-bold text-[15px]">{formatCardioDistance(stepDistanceMeters(blockStep))}</span>
                                                              )}
                                                              {(() => { const p = calculatePace(blockStep.vma_percentage, athleteVma); return p ? <><span className="text-muted-foreground/50">•</span><span className="text-blue-400 font-bold text-[15px]">{p}</span></> : null; })()}
                                                              {blockStep.target_heart_rate && (() => {
                                                                const zNum = parseInt(String(blockStep.target_heart_rate).replace("Z", ""));
                                                                const FCR_ZONES_DISP = [{z:1,pMin:50,pMax:60},{z:2,pMin:60,pMax:70},{z:3,pMin:70,pMax:80},{z:4,pMin:80,pMax:90},{z:5,pMin:90,pMax:100}];
                                                                const zd = FCR_ZONES_DISP.find(z => z.z === zNum);
                                                                const bpmStr = zd && athleteFcMax && athleteFcRepos
                                                                  ? ` · ${Math.round(athleteFcRepos + (athleteFcMax - athleteFcRepos) * zd.pMin / 100)}–${Math.round(athleteFcRepos + (athleteFcMax - athleteFcRepos) * zd.pMax / 100)} bpm`
                                                                  : "";
                                                                return (
                                                                  <>
                                                                    <span className="text-muted-foreground/50">•</span>
                                                                    <span className="text-rose-400 font-bold text-[15px]">❤️ {blockStep.target_heart_rate}{bpmStr}</span>
                                                                  </>
                                                                );
                                                              })()}
                                                              {typeof blockStep.rpe === "number" && blockStep.rpe > 0 && (
                                                                <>
                                                                  <span className="text-muted-foreground">•</span>
                                                                  <span className="text-primary font-medium">RPE: {blockStep.rpe}</span>
                                                                </>
                                                              )}
                                                            </div>
                                                          </div>
                                                        );
                                                      })}
                                                    </div>
                                                  </div>
                                                );
                                              }
                                              
                                               // Sinon, c'est une étape individuelle
                                              const pace = calculatePace(step.vma_percentage, athleteVma);
                                              return (
                                                <div
                                                  key={step.id}
                                                  className={`text-[13px] rounded-r-md px-3 py-2.5 ${(step.movement_type === "marche" || step.movement_type === "repos") ? "border-l-[3px] border-blue-400/70 bg-blue-500/5" : step.movement_type === "velo" ? "border-l-[3px] border-cyan-400/70 bg-cyan-500/5" : "border-l-[3px] border-orange-400/70 bg-orange-500/5"}`}
                                                >
                                                  <div className="flex gap-x-2 gap-y-1 flex-wrap items-center">
                                                    <span className="font-extrabold capitalize text-[15px]" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>{step.movement_type}</span>
                                                    <span className="text-muted-foreground/50">•</span>
                                                    {step.effort_type === "duration" ? (
                                                      <span className="font-bold text-[15px]">{formatCardioTime(step.duration)}</span>
                                                    ) : (
                                                      <span className="font-bold text-[15px]">{formatCardioDistance(stepDistanceMeters(step))}</span>
                                                    )}
                                                    {(() => { const p = calculatePace(step.vma_percentage, athleteVma); return p ? <><span className="text-muted-foreground/50">•</span><span className="text-blue-400 font-bold text-[15px]">{p}</span></> : null; })()}
                                                    {step.ftp_percentage ? (
                                                      <>
                                                        <span className="text-muted-foreground">•</span>
                                                        <span className="text-amber-400 font-medium">
                                                          {athleteFtp ? `${Math.round(athleteFtp * step.ftp_percentage / 100)} W` : `${step.ftp_percentage}% FTP`}
                                                        </span>
                                                      </>
                                                    ) : null}
                                                    {step.target_heart_rate && (() => {
                                                      const zNum = parseInt(String(step.target_heart_rate).replace("Z", ""));
                                                      const FCR_ZONES_DISP = [{z:1,pMin:50,pMax:60},{z:2,pMin:60,pMax:70},{z:3,pMin:70,pMax:80},{z:4,pMin:80,pMax:90},{z:5,pMin:90,pMax:100}];
                                                      const zd = FCR_ZONES_DISP.find(z => z.z === zNum);
                                                      const bpmStr = zd && athleteFcMax && athleteFcRepos
                                                        ? ` · ${Math.round(athleteFcRepos + (athleteFcMax - athleteFcRepos) * zd.pMin / 100)}–${Math.round(athleteFcRepos + (athleteFcMax - athleteFcRepos) * zd.pMax / 100)} bpm`
                                                        : "";
                                                      return (
                                                        <>
                                                          <span className="text-muted-foreground/50">•</span>
                                                          <span className="text-rose-400 font-bold text-[15px]">❤️ {step.target_heart_rate}{bpmStr}</span>
                                                        </>
                                                      );
                                                    })()}
                                                    {typeof step.rpe === "number" && step.rpe > 0 && (
                                                      <>
                                                        <span className="text-muted-foreground">•</span>
                                                        <span className="text-primary font-medium">RPE: {step.rpe}</span>
                                                      </>
                                                    )}
                                                  </div>
                                                </div>
                                              );
                                            });
                                          })()}
                                        </div>
                                      );
                                    } catch (e) {
                                      return (
                                        <p className="text-sm text-muted-foreground mt-2">{item.cardio_content}</p>
                                      );
                                    }
                                   })()}
                                {item.commentaire && (
                                  <div className="bg-background/50 p-2 rounded-md border border-border/50 mt-2">
                                    <span className="text-xs font-medium text-muted-foreground">Commentaire: </span>
                                    <p className="text-xs mt-1">{item.commentaire}</p>
                                  </div>
                                )}
                                {item.cardio_pace && (
                                  <Badge variant="outline" className="text-xs">
                                    {item.cardio_pace}
                                  </Badge>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {isCompleted && allCompleted && !isCardio && (
                          <p className="text-[11px] text-muted-foreground mt-1.5">
                            RPE ressenti : <span className="font-semibold text-foreground">{item.sportif_rpe || "-"}</span>
                          </p>
                        )}

                        {isCompleted && allCompleted && isCardio && (
                          <div className="border-t pt-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-xs flex-wrap flex-1">
                                <Badge variant="secondary" className="text-xs bg-primary/10 text-primary">
                                  RPE ressenti: {item.sportif_rpe || "-"}
                                </Badge>
                                {item.sportif_feedback_at && (
                                  <span className="text-muted-foreground">
                                    {new Date(item.sportif_feedback_at).toLocaleDateString("fr-FR", {
                                      day: "2-digit",
                                      month: "2-digit",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}
                                  </span>
                                )}
                              </div>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 flex-shrink-0"
                                onClick={(e) => handleOpenEditFeedback(item, e)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                            {item.sportif_comment && (
                              <p className="text-xs text-muted-foreground italic">💬 {item.sportif_comment}</p>
                            )}

                            {/* Données réelles saisies (pour séances cardio) */}
                            {(item.actual_distance_km || item.actual_duration_minutes || item.actual_pace_min_per_km || item.actual_avg_heart_rate) && (
                              <div className="bg-green-50 dark:bg-green-950/20 p-2 rounded-md border border-green-200 dark:border-green-800">
                                <div className="text-xs font-medium text-green-700 dark:text-green-400 mb-1">Tes données de la séance</div>
                                <div className="flex gap-3 flex-wrap text-xs">
                                  {item.actual_distance_km && (
                                    <div><span className="text-muted-foreground">Distance: </span><span className="font-medium text-green-900 dark:text-green-100">{item.actual_distance_km} km</span></div>
                                  )}
                                  {item.actual_duration_minutes && (
                                    <div><span className="text-muted-foreground">Durée: </span><span className="font-medium text-green-900 dark:text-green-100">{item.actual_duration_minutes} min</span></div>
                                  )}
                                  {item.actual_pace_min_per_km && (
                                    <div><span className="text-muted-foreground">Allure: </span><span className="font-medium text-green-900 dark:text-green-100">{formatPaceFromDecimal(parsePaceToDecimal(item.actual_pace_min_per_km)) || `${item.actual_pace_min_per_km}`}</span></div>
                                  )}
                                  {item.actual_avg_heart_rate && (
                                    <div><span className="text-muted-foreground">FC moy: </span><span className="font-medium text-green-900 dark:text-green-100">{item.actual_avg_heart_rate} bpm</span></div>
                                  )}
                                  {(item as any).actual_max_heart_rate && (
                                    <div><span className="text-muted-foreground">FC max: </span><span className="font-medium text-green-900 dark:text-green-100">{(item as any).actual_max_heart_rate} bpm</span></div>
                                  )}
                                  {(item as any).actual_cadence && (
                                    <div><span className="text-muted-foreground">Cadence: </span><span className="font-medium text-green-900 dark:text-green-100">{Math.round((item as any).actual_cadence)} spm</span></div>
                                  )}
                                  {(item as any).actual_elevation_gain != null && (item as any).actual_elevation_gain > 0 && (
                                    <div><span className="text-muted-foreground">Dénivelé: </span><span className="font-medium text-green-900 dark:text-green-100">+{Math.round((item as any).actual_elevation_gain)} m</span></div>
                                  )}
                                  {(item as any).actual_calories && (
                                    <div><span className="text-muted-foreground">Calories: </span><span className="font-medium text-green-900 dark:text-green-100">{(item as any).actual_calories} kcal</span></div>
                                  )}
                                </div>
                                {(item as any).actual_heart_rate_zones?.length > 0 && (
                                  <div className="mt-2 pt-2 border-t border-green-200 dark:border-green-800">
                                    <HeartRateZonesBar zones={(item as any).actual_heart_rate_zones} fcMax={athleteFcMax} fcRepos={athleteFcRepos} />
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              }
            })
          )}
        </div>

        {canAddExercises && !isCardioSession && sessionId && (
          <div className="pt-1">
            <AthleteAddExerciseButton sessionId={sessionId} onAdded={loadSessionDetail} />
          </div>
        )}

        {/* Fin de séance — bloc bas, point de sortie clair même si tous les exos ne sont pas faits */}
        {!isCardioSession && !session?.completed_at && isSessionActive && !allCompleted && (
          <div className="mt-4 rounded-2xl border-2 border-primary/40 bg-primary/[0.06] p-4">
            <p className="text-sm font-semibold text-center mb-1" style={{ fontFamily: "'Sora', system-ui, sans-serif" }}>
              Tu as terminé (même sans tout faire) ?
            </p>
            <p className="text-[13px] text-muted-foreground text-center mb-3 leading-snug">
              Les exercices non faits seront marqués « non fait ».
            </p>
            <Button
              onClick={() => setFinishConfirm(true)}
              className="w-full h-13 py-3 gap-2 text-base font-bold"
            >
              <CheckCircle2 className="h-5 w-5" /> Finir la séance
            </Button>
          </div>
        )}

        {/* Option : je n'ai pas fait cette séance (si pas déjà faite/non faite) */}
        {!session?.completed_at && !(session as any)?.skipped && !allCompleted && (
          <button
            type="button"
            onClick={() => setNotDoneConfirm(true)}
            className="mt-3 mx-auto block text-xs text-muted-foreground hover:text-destructive underline underline-offset-2"
          >
            Je n'ai pas fait cette séance
          </button>
        )}
      </div>

      <CardioFeedbackDialog
        open={cardioFeedbackDialogOpen}
        onOpenChange={setCardioFeedbackDialogOpen}
        exerciseName={selectedCardioExercise?.exercice || ""}
        sessionName={session?.name}
        sportifId={session?.sportif_id}
        onValidate={handleCardioFeedback}
        onCancel={handleCancelCardioFeedback}
      />

      {/* Dialog d'édition des feedbacks */}
      <EditExerciseFeedbackDialog
        open={editFeedbackDialogOpen}
        onOpenChange={setEditFeedbackDialogOpen}
        onSaved={loadSessionDetail}
        exercise={editingExercise}
      />

      {/* Dialog de validation de séance */}
      <SessionCompletionDialog
        open={completionDialogOpen}
        onOpenChange={setCompletionDialogOpen}
        onValidate={handleSessionCompletion}
        onCancel={handleCancelCompletion}
        sessionName={session?.name}
        sessionType={getSessionType()}
        initialDurationSeconds={sessionDuration}
        defaultRpe={(() => {
          // Calcul du RPE moyen à partir des retours de tous les exercices
          const rpes: number[] = [];
          exercises.forEach((item: any) => {
            if (item.isSuperset) {
              item.exercises?.forEach((ex: any) => {
                if (ex.sportif_rpe != null) rpes.push(Number(ex.sportif_rpe));
              });
            } else {
              if (item.sportif_rpe != null) rpes.push(Number(item.sportif_rpe));
            }
          });
          if (rpes.length === 0) return undefined;
          return Math.round(rpes.reduce((a, b) => a + b, 0) / rpes.length);
        })()}
      />

      {/* Dialog de modification de séance validée */}
      <EditSessionDialog
        open={editSessionDialogOpen}
        onOpenChange={setEditSessionDialogOpen}
        onSaved={loadSessionDetail}
        sessionId={sessionId || ""}
        sessionName={session?.name}
        sessionType={getSessionType()}
        currentData={{
          completedAt: session?.completed_at,
          durationMinutes: session?.duration_minutes,
          sessionRpe: session?.session_rpe,
          sessionComment: session?.session_comment,
          garminLink: (session as any)?.garmin_link ?? null,
        }}
      />
    </div>
  );
}
