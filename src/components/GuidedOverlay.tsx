import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePortalContainer } from "@/hooks/usePortalContainer";
import { X, Check, Play, Pause, ChevronRight, ChevronLeft, MessageSquarePlus, Pencil, Video } from "lucide-react";
import { ExerciseVideoDialog } from "@/components/ExerciseVideoDialog";
import { SoundSystem } from "@/lib/soundSystem";

export interface GuidedStep {
  id: string;
  type: "work" | "recup" | "intro";
  stepLabel?: string;
  serieLabel?: string;
  exName?: string;
  exColor?: string;
  exNumber?: number;
  // work
  isDuration?: boolean;
  seconds?: number;
  targetReps?: string;
  targetCharge?: string;
  chargeNeedsInput?: boolean;
  isDistance?: boolean;
  perSide?: boolean;
  refCharge?: string;  // charge demandée (consigne) pour affichage
  refRpe?: string;     // RPE demandé
  refTempo?: string;   // tempo demandé
  description?: string; // consigne d'exécution (bibliothèque) affichée sur la 1re série
  videoUrl?: string;   // lien vidéo de démonstration si dispo
  phaseLabel?: string;
  phaseColor?: string;
  autoStart?: boolean;   // l'effort démarre seul (enchaînement) au lieu d'attendre « Je suis prêt »
  autoAdvance?: boolean; // passe automatiquement à l'étape suivante quand le chrono se termine
  prepSeconds?: number;  // décompte de préparation avant l'effort (10s au 1er tour)
  // recup
  nextLabel?: string;
  nextPreview?: string;
  rpeTargets?: { id: string; label: string; color?: string }[];
  exId?: string;        // id de l'exercice d'origine (pour reporter tout l'exo)
  compact?: boolean;    // masque l'en-tête (numéro + nom) — transitions entre séries
  coachNote?: string;   // commentaire du coach, mis en évidence
  introTitle?: string;  // titre d'un écran d'intro (ex: superset)
  serieKey?: string;    // identifie les étapes d'une même série (effort + récup/RPE) pour le saut
  endOfExercise?: boolean; // récup posée après la dernière série d'un exercice (ou d'un superset)
  doneLabel?: string;   // nom affiché sous « Exercice terminé » (ex : superset complet)
  // callbacks
  onDone?: (data: { reps?: string; charge?: string }) => void;
  onSkip?: () => void;
  onSkipSerie?: () => void; // marque CETTE série non faite et saute à la suivante
  onDefer?: () => void; // reporter cet exercice (toutes ses séries) en fin de séance
  onRpe?: (rpe: number, targetId?: string) => void;
  onComment?: (text: string) => void;
}

interface DoneRecap { reps?: string; charge?: string; isDistance?: boolean; isDuration?: boolean; }
type Mode = "idle" | "prep" | "run" | "paused" | "stopped";

const RPE_COLOR = (v: number) => (v <= 3 ? "#52b788" : v <= 6 ? "#c9944a" : v <= 8 ? "#f59e0b" : "#e56464");
const fmt = (s: number) => `${Math.floor(Math.max(0, s) / 60).toString().padStart(2, "0")}:${Math.floor(Math.max(0, s) % 60).toString().padStart(2, "0")}`;
const sora = { fontFamily: "'Sora', system-ui, sans-serif" } as const;

export function GuidedOverlay({ steps, onClose, onFinish, initialIdx, onStepChange, baseElapsed }: { steps: GuidedStep[]; onClose: () => void; onFinish?: () => void; initialIdx?: number; onStepChange?: (idx: number) => void; baseElapsed?: number }) {
  const [idx, setIdx] = useState(initialIdx ?? 0);
  // Conteneur de portail dédié (évite les crashs NotFoundError entre portails).
  const portalEl = usePortalContainer("guided-overlay");
  // Chrono de séance : démarre au lancement (reprend la durée déjà écoulée si fournie).
  const [elapsed, setElapsed] = useState(baseElapsed ?? 0);
  useEffect(() => {
    const t0 = Date.now();
    const base = baseElapsed ?? 0;
    const i = setInterval(() => setElapsed(base + Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [remaining, setRemaining] = useState(0);
  const [mode, setMode] = useState<Mode>("idle");
  const [reps, setReps] = useState("");
  const [charge, setCharge] = useState("");
  const [comment, setComment] = useState("");
  const [showComment, setShowComment] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [rpeAck, setRpeAck] = useState<Record<string, number>>({});
  // Parcours « écran RPE → écran récup » : sur une étape récup avec RPE, l'athlète
  // saisit d'abord RPE + commentaire (le chrono de récup tourne déjà), puis valide
  // et passe sur l'écran de récup, qui enchaîne seul à la fin du chrono.
  const [rpeDone, setRpeDone] = useState(false);
  const soundRef = useRef<SoundSystem | null>(null);
  const sound = () => {
    if (!soundRef.current) { try { soundRef.current = new SoundSystem("gym"); } catch { /* audio indispo */ } }
    return soundRef.current;
  };
  useEffect(() => () => { try { soundRef.current?.close(); } catch { /* ignore */ } }, []);
  const [lastDone, setLastDone] = useState<DoneRecap | null>(null);
  const [err, setErr] = useState("");
  // Report de la dernière valeur saisie par exercice → préremplit les séries suivantes
  const carryRef = useRef<Record<string, { charge: string; reps: string }>>({});

  const step = steps[idx];
  const total = steps.length;

  // Sauvegarde la progression (pour reprendre là où on s'est arrêté).
  useEffect(() => { onStepChange?.(idx); }, [idx, onStepChange]);
  const isWorkDur = step?.type === "work" && step?.isDuration === true;
  const isRecup = step?.type === "recup";

  // Refs pour lire mode/remaining à tout moment sans stale closure
  const modeRef = useRef<Mode>("idle");
  const remainingRef = useRef(0);
  useEffect(() => { modeRef.current = mode; }, [mode]);
  useEffect(() => { remainingRef.current = remaining; }, [remaining]);

  // Sauvegarde instantanée quand l'app part en arrière-plan (iOS PWA / onglet caché)
  useEffect(() => {
    if (!(isRecup || isWorkDur) || !step?.id || !step?.seconds) return;
    const stepId = step.id;
    const stepSeconds = step.seconds;
    const onHide = () => {
      if (document.visibilityState !== "hidden") return;
      const m = modeRef.current;
      const r = remainingRef.current;
      if (m !== "run" && m !== "prep") return;
      const startTimestamp = m === "run"
        ? Date.now() - (stepSeconds - r) * 1000
        : Date.now();
      localStorage.setItem(`guided-timer-${stepId}`, JSON.stringify({ startTimestamp, targetSeconds: stepSeconds }));
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step?.id, step?.seconds, isRecup, isWorkDur]);

  const clearTimerKey = (s: GuidedStep | undefined) => {
    if (s?.id) { localStorage.removeItem(`guided-timer-${s.id}`); localStorage.removeItem(`guided-rpe-done-${s.id}`); }
  };

  const goNext = () => {
    clearTimerKey(step);
    if (idx >= total - 1) { onFinish?.(); onClose(); return; }
    setIdx((i) => i + 1);
  };
  const goPrev = () => {
    // Depuis l'écran de récup : retour à l'écran RPE de la même série (le chrono continue).
    if (isRecup && step?.onRpe && rpeDone) { localStorage.removeItem(`guided-rpe-done-${step.id}`); setRpeDone(false); return; }
    clearTimerKey(step);
    setIdx((i) => Math.max(0, i - 1));
  };
  // « Série non faite » : enregistre le saut puis avance au-delà de toutes les
  // étapes de la même série (effort(s) + récup/RPE), jusqu'à la série suivante.
  const skipSerie = () => {
    clearTimerKey(step);
    step.onSkipSerie?.();
    const key = step.serieKey;
    let j = idx + 1;
    if (key) { while (j < total && steps[j]?.serieKey === key) j++; }
    if (j >= total) { onFinish?.(); onClose(); return; }
    setIdx(j);
  };

  // Initialisation à chaque étape
  useEffect(() => {
    if (!step) return;
    // Préremplit avec le report (dernière saisie de cet exercice) si présent, sinon le prévu
    const carry = carryRef.current[step.exName || "_"];
    setReps(carry?.reps ?? step.targetReps ?? "");
    setCharge(carry?.charge ?? step.targetCharge ?? "");
    setComment(""); setShowComment(false); setShowEdit(false); setErr("");
    setRpeAck({});
    // RPE déjà validé avant d'avoir quitté l'écran (app rechargée) : on reste sur la récup.
    setRpeDone(localStorage.getItem(`guided-rpe-done-${step.id}`) === "1");
    // Le récap « Série validée » ne vaut que pour la série qu'on vient de finir.
    if (step.type !== "recup") setLastDone(null);
    // Tentative de restauration depuis localStorage (recup ET work en durée)
    if ((isRecup || isWorkDur) && step.seconds && step.seconds > 0) {
      const savedKey = `guided-timer-${step.id}`;
      const saved = localStorage.getItem(savedKey);
      if (saved) {
        try {
          const { startTimestamp, targetSeconds } = JSON.parse(saved);
          const elapsed = Math.floor((Date.now() - startTimestamp) / 1000);
          const restored = Math.max(0, targetSeconds - elapsed);
          if (restored > 0) { setRemaining(restored); setMode("run"); return; }
          // Chrono déjà écoulé pendant l'absence : on ne le relance pas depuis le début.
          localStorage.removeItem(savedKey);
          setRemaining(0); setMode("stopped"); return;
        } catch { /* ignore */ }
        localStorage.removeItem(savedKey);
      }
    }
    if (isRecup) {
      if (step.seconds && step.seconds > 0) { setRemaining(step.seconds); setMode("run"); }
      else { setRemaining(0); setMode("stopped"); }
    } else if (isWorkDur) {
      if (step.autoStart) {
        if (step.prepSeconds && step.prepSeconds > 0) { setRemaining(step.prepSeconds); setMode("prep"); }
        else { setRemaining(step.seconds || 0); setMode("run"); }
      } else { setRemaining(step.seconds || 0); setMode("idle"); }
    } else {
      setMode("stopped");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, step?.id]);

  // Sauvegarder le timestamp quand le timer tourne (recup OU work en durée)
  // Inclut le mode "prep" : si l'athlète quitte pendant le compte à rebours de démarrage,
  // on restaure en sautant la prépa (startTimestamp = maintenant, travail plein).
  useEffect(() => {
    if ((mode === "run" || mode === "prep") && (isRecup || isWorkDur) && step?.id && step?.seconds) {
      const savedKey = `guided-timer-${step.id}`;
      const existing = localStorage.getItem(savedKey);
      if (!existing) {
        // En mode "run" : calcul précis depuis remaining. En mode "prep" : pleine durée.
        const startTimestamp = mode === "run"
          ? Date.now() - (step.seconds - remaining) * 1000
          : Date.now();
        localStorage.setItem(savedKey, JSON.stringify({
          startTimestamp,
          targetSeconds: step.seconds,
        }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, step?.id]);


  // Décompte (prep → run → stop). Ne passe jamais à l'étape suivante tout seul.
  useEffect(() => {
    if (mode !== "prep" && mode !== "run") return;
    const t = setInterval(() => {
      setRemaining((r) => {
        if (r <= 1) {
          if (mode === "prep") { setMode("run"); return step?.seconds || 0; }
          setMode("stopped"); return 0;
        }
        return r - 1;
      });
    }, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, idx]);

  // Nettoyer la clé quand le timer se termine
  useEffect(() => {
    if (mode === "stopped" && step?.id) {
      localStorage.removeItem(`guided-timer-${step.id}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // Signaux de récup : bip à 10 s de la fin, « GO » + vibration à 0.
  const prevModeRef = useRef<Mode>("idle");
  useEffect(() => {
    const prevMode = prevModeRef.current;
    prevModeRef.current = mode;
    if (!isRecup || !step?.seconds) return;
    if (mode === "run" && remaining === 10) { try { sound()?.beep(880, 0.12); } catch { /* ignore */ } }
    if (mode === "stopped" && prevMode === "run") {
      try { sound()?.go(); } catch { /* ignore */ }
      try { navigator.vibrate?.([120, 60, 120]); } catch { /* ignore */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, remaining]);

  // Auto-enchaînement quand le chrono se termine :
  //  - étape marquée autoAdvance sans RPE (effort en durée, récup sans saisie) ;
  //  - étape récup avec RPE, une fois la RPE validée (écran de récup).
  // Si la récup se termine alors que l'athlète est encore sur l'écran RPE, on
  // attend qu'il valide (la validation enchaîne alors directement).
  useEffect(() => {
    if (mode !== "stopped") return;
    const restOver = isRecup && !!step?.onRpe && rpeDone && !!step?.seconds;
    if (!restOver && (!step?.autoAdvance || step?.onRpe)) return;
    const t = setTimeout(() => { goNext(); }, restOver ? 1200 : 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, idx, rpeDone]);

  if (!step) return null;

  const beginEffort = () => {
    if (step.prepSeconds && step.prepSeconds > 0) { setRemaining(step.prepSeconds); setMode("prep"); }
    else { setRemaining(step.seconds || 0); setMode("run"); }
  };

  const doneWork = () => {
    try { sound()?.prime(); } catch { /* ignore */ }
    if (step.chargeNeedsInput && !charge.trim()) { setErr("Indique la charge utilisée avant de continuer"); return; }
    // N'enregistrer la valeur réalisée QUE si elle diffère du prévu (sinon le coach croit à une modif)
    const repsChanged = reps.trim() !== (step.targetReps ?? "").trim();
    const chargeChanged = charge.trim() !== (step.targetCharge ?? "").trim();
    step.onDone?.({
      reps: repsChanged ? (reps.trim() || undefined) : undefined,
      charge: chargeChanged ? (charge.trim() || undefined) : undefined,
    });
    // Report vers les séries suivantes du même exercice (garde la dernière saisie)
    const key = step.exName || "_";
    const prev = carryRef.current[key] || { charge: "", reps: "" };
    carryRef.current[key] = { charge: charge.trim() || prev.charge, reps: reps.trim() || prev.reps };
    setLastDone({ reps: reps.trim(), charge: charge.trim(), isDistance: step.isDistance, isDuration: step.isDuration });
    goNext();
  };
  const skipWork = () => { step.onSkip?.(); goNext(); };
  const pickRpe = (v: number, targetId?: string) => { setErr(""); step.onRpe?.(v, targetId); setRpeAck((p) => ({ ...p, [targetId ?? "_"]: v })); };

  const rpeRows = step.rpeTargets && step.rpeTargets.length > 0 ? step.rpeTargets : [{ id: "_", label: "", color: undefined as string | undefined }];
  const rpeComplete = !step.onRpe || rpeRows.every((r) => rpeAck[r.id] != null);
  const restRunning = isRecup && !!step.seconds && step.seconds > 0 && mode !== "stopped";
  const showRpeScreen = isRecup && !!step.onRpe && !rpeDone;
  // Écran RPE → « Valider » : enregistre, puis bascule sur l'écran de récup
  // (ou enchaîne directement si la récup est déjà finie / inexistante).
  const validateRpe = () => {
    if (!rpeComplete) { setErr("Renseigne ton RPE avant de valider"); return; }
    if (step.onComment && comment.trim()) step.onComment(comment.trim());
    setErr("");
    // Récup en cours, ou fin d'exercice (écran de transition « Suivant ») : on reste.
    if (restRunning || step.endOfExercise) {
      try { localStorage.setItem(`guided-rpe-done-${step.id}`, "1"); } catch { /* ignore */ }
      setRpeDone(true);
      return;
    }
    goNext();
  };
  // Écran de récup → « Passer la récup » (volontaire) ou « Continuer » une fois finie.
  const continueRecup = () => { goNext(); };

  const phaseColor = step.phaseColor || "#52b788";
  const bigPhase = mode === "prep" ? "👊 Prépare-toi" : mode === "idle" ? "Prêt ?" : mode === "stopped" ? "✅ Terminé" : (step.phaseLabel || "🔥 Vas-y");
  const hasCarry = !!carryRef.current[step.exName || "_"];
  const repsCarried = hasCarry && (reps || "").trim() !== (step.targetReps ?? "").trim() && !!reps.trim();
  const chargeCarried = hasCarry && (charge || "").trim() !== (step.targetCharge ?? "").trim() && !!charge.trim();

  const ChargeInput = (
    <label className="bg-[#141414] border border-white/10 rounded-2xl p-3 block">
      <div className="text-[11px] text-muted-foreground uppercase">Charge réalisée{step.chargeNeedsInput ? " (obligatoire)" : ""}</div>
      <div className="flex items-baseline gap-1.5 mt-1">
        <input value={charge} onChange={(e) => { setCharge(e.target.value); setErr(""); }} inputMode="decimal"
          className={`w-24 bg-transparent border-0 border-b-2 outline-none text-2xl font-extrabold ${step.chargeNeedsInput && !charge ? "border-[#f59e0b] text-[#f59e0b]" : "border-[#c9944a]"}`} style={sora}
          placeholder={step.chargeNeedsInput ? "?" : ""} />
        <span className="text-sm text-muted-foreground font-bold">kg</span>
      </div>
    </label>
  );
  const RepsInput = (
    <label className="bg-[#141414] border border-white/10 rounded-2xl p-3 block">
      <div className="text-[11px] text-muted-foreground uppercase">{step.isDuration ? "Durée réalisée (s)" : step.isDistance ? "Distance (m)" : "Reps réalisées"}</div>
      <div className="flex items-baseline gap-1.5 mt-1">
        <input value={reps} onChange={(e) => setReps(e.target.value)} inputMode="numeric"
          className="w-20 bg-transparent border-0 border-b-2 border-[#5aa9e6] outline-none text-2xl font-extrabold" style={sora} />
      </div>
    </label>
  );

  const CommentField = !showComment ? (
    <button onClick={() => setShowComment(true)} className="w-full h-11 rounded-xl border border-white/15 bg-[#161616] text-[13px] font-semibold text-muted-foreground flex items-center justify-center gap-2" style={sora}>
      <MessageSquarePlus className="h-[18px] w-[18px]" /> Laisser un commentaire
    </button>
  ) : (
    <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} autoFocus placeholder="Ton ressenti sur cette série…"
      className="w-full rounded-xl border border-white/15 bg-[#161616] p-3 text-[14px] outline-none resize-none" style={sora} />
  );

  return createPortal(
    <div className="fixed inset-0 z-[200] bg-[#0c0c0c] text-white flex flex-col"
      style={{ paddingTop: "calc(1rem + env(safe-area-inset-top))", paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}>
      <div className="px-4 flex flex-col gap-4 flex-1 overflow-y-auto max-w-lg mx-auto w-full">
        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-1.5">
            {idx > 0 && (
              <button onClick={goPrev} aria-label="Étape précédente" className="p-1 -ml-1 text-muted-foreground active:scale-90 transition-transform">
                <ChevronLeft className="h-6 w-6" />
              </button>
            )}
            <span className="text-[13px] font-bold uppercase tracking-wide text-[#c9944a]">Séance guidée</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[13px] font-bold tabular-nums text-muted-foreground">⏱ {fmt(elapsed)}</span>
            <button onClick={onClose} aria-label="Quitter le mode guidé" className="p-1 text-muted-foreground"><X className="h-6 w-6" /></button>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5 text-[12px] text-muted-foreground">
            <span className="font-semibold text-[#c9944a]">{Math.round(((idx + 1) / total) * 100)}% complété</span>
            {step.serieLabel && <span>{step.serieLabel}</span>}
          </div>
          <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
            <div className="h-full bg-[#c9944a] rounded-full transition-all" style={{ width: `${((idx + 1) / total) * 100}%` }} />
          </div>
        </div>

        {step.type === "intro" ? (
          <div className="flex-1 flex flex-col justify-center gap-4 text-center">
            <div className="flex flex-col items-center gap-2">
              <span className="text-[13px] font-bold uppercase tracking-wide" style={{ color: step.exColor || "#5aa9e6" }}>{step.introTitle || "Superset"}</span>
              {step.exName && <h2 className="text-2xl font-extrabold uppercase leading-tight" style={{ color: step.exColor || "#5aa9e6", ...sora }}>{step.exName}</h2>}
            </div>
            {step.coachNote && (
              <div className="mx-auto max-w-md w-full rounded-xl px-3.5 py-2.5 text-left flex items-start gap-2" style={{ border: "1px solid #c9944a55", background: "rgba(201,148,74,0.12)" }}>
                <span className="text-base leading-none">📝</span>
                <p className="text-[14px] text-[#c9944a] font-semibold leading-snug whitespace-pre-line">{step.coachNote}</p>
              </div>
            )}
            {step.description && (
              <div className="mx-auto max-w-md w-full rounded-2xl bg-white/[0.04] border border-white/10 px-4 py-3 text-left">
                <p className="text-[14px] leading-relaxed text-white/85 whitespace-pre-line">{step.description}</p>
              </div>
            )}
            {step.videoUrl && (
              <ExerciseVideoDialog url={step.videoUrl} title={step.exName}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[13px] font-bold mx-auto"
                style={{ border: "1px solid #c9944a55", background: "rgba(201,148,74,0.1)", color: "#c9944a", ...sora }}>
                <Video className="h-4 w-4" /> Revoir la démo
              </ExerciseVideoDialog>
            )}
          </div>
        ) : step.type === "work" ? (
          <div className="flex-1 flex flex-col justify-center gap-5">
            <div className="text-center">
              {step.coachNote && !step.compact && (
                <div className="mb-3 mx-auto max-w-md rounded-xl px-3.5 py-2.5 text-left flex items-start gap-2" style={{ border: "1px solid #c9944a55", background: "rgba(201,148,74,0.12)" }}>
                  <span className="text-base leading-none">📝</span>
                  <p className="text-[14px] text-[#c9944a] font-semibold leading-snug whitespace-pre-line">{step.coachNote}</p>
                </div>
              )}
              {step.exName && !step.compact && (
                <div className="flex flex-col items-center gap-2">
                  {step.exNumber != null && (
                    <span className="h-6 w-6 rounded-full flex items-center justify-center text-[12px] font-extrabold" style={{ background: step.exColor || "#c9944a", color: "#1a1a1a" }}>{step.exNumber}</span>
                  )}
                  <h2 className="text-2xl sm:text-3xl font-extrabold uppercase leading-tight tracking-tight" style={{ color: step.exColor || "#c9944a", ...sora }}>{step.exName}</h2>
                </div>
              )}
              {step.description && (
                <p className="mt-2 text-[13px] leading-snug text-white/70 max-w-md mx-auto whitespace-pre-line">{step.description}</p>
              )}
              {/* Consigne demandée par le coach — RPE en priorité */}
              {step.refRpe && (() => {
                const v = parseInt(step.refRpe) || 0;
                const c = RPE_COLOR(v);
                const word = v <= 3 ? "Facile" : v <= 5 ? "Modéré" : v <= 6 ? "Soutenu" : v <= 8 ? "Difficile" : "Maximal";
                return (
                  <div className="mt-3 inline-flex flex-col items-center rounded-2xl px-5 py-2" style={{ background: `${c}1f`, border: `1px solid ${c}55` }}>
                    <span className="text-[10px] uppercase tracking-wide text-muted-foreground leading-none">Effort à viser</span>
                    <span className="text-xl font-extrabold leading-tight" style={{ color: c, ...sora }}>RPE {v} · {word}</span>
                  </div>
                );
              })()}
              {(step.refCharge || step.refTempo) && (
                <div className="flex items-center justify-center gap-1.5 flex-wrap mt-2">
                  {step.refCharge && <span className="text-[12px] font-semibold px-2 py-0.5 rounded-md bg-white/10">Charge {step.refCharge}</span>}
                  {step.refTempo && <span className="text-[12px] font-semibold px-2 py-0.5 rounded-md bg-[#9c7bd6]/20 text-[#b79ae6] font-mono">Tempo {step.refTempo}</span>}
                </div>
              )}
              {step.videoUrl && (
                <ExerciseVideoDialog url={step.videoUrl} title={step.exName}
                  className="inline-flex items-center gap-2 mt-3 px-3 py-1.5 rounded-full text-[13px] font-bold"
                  style={{ border: "1px solid #c9944a55", background: "rgba(201,148,74,0.1)", color: "#c9944a", ...sora }}
                >
                  <Video className="h-4 w-4" /> Revoir la démo
                </ExerciseVideoDialog>
              )}
              {step.isDuration ? (
                <div className="mt-5 bg-[#141414] rounded-3xl p-7" style={{ border: `2px solid ${(mode === "prep" ? "#f59e0b" : phaseColor)}55` }}>
                  <div className="font-extrabold tabular-nums leading-none text-[72px]" style={sora}>{fmt(remaining)}</div>
                  <div className="text-2xl font-extrabold mt-3" style={{ color: mode === "prep" ? "#f59e0b" : phaseColor }}>{bigPhase}</div>
                  {(mode === "run" || mode === "paused") && (
                    <div className="h-2 bg-white/10 rounded-full overflow-hidden mt-4">
                      <div className="h-full rounded-full" style={{ width: `${step.seconds ? ((step.seconds - remaining) / step.seconds) * 100 : 0}%`, background: phaseColor }} />
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="text-[13px] text-muted-foreground mt-4 uppercase tracking-wide">À réaliser</div>
                  <div className="text-[64px] font-extrabold leading-none mt-1" style={sora}>
                    {reps || step.targetReps || "—"}<span className="text-2xl text-muted-foreground font-bold"> {step.isDistance ? "m" : "reps"}{step.perSide ? " /côté" : ""}</span>
                  </div>
                  {repsCarried && <div className="text-[12px] text-[#f59e0b] font-semibold mt-1">↻ Ajusté d'après ta série précédente (prévu {step.targetReps})</div>}
                </>
              )}
            </div>

            {/* Champs : visibles si charge obligatoire, report en cours, ou « Fait, mais modifié » */}
            {(step.chargeNeedsInput || showEdit || repsCarried || chargeCarried) && (
              <div className="grid grid-cols-2 gap-3">
                {(step.chargeNeedsInput || chargeCarried || showEdit || !!(step.targetCharge && step.targetCharge.trim())) && ChargeInput}
                {(showEdit || repsCarried || !step.isDuration) && RepsInput}
              </div>
            )}
            {chargeCarried && <p className="text-[12px] text-[#f59e0b] font-semibold text-center">↻ Charge ajustée d'après ta série précédente (prévu {step.targetCharge} kg)</p>}

            {err && <p className="text-[13px] text-[#e56464] font-medium text-center">{err}</p>}
          </div>
        ) : showRpeScreen ? (
          /* ── Écran 1 : RPE + commentaire (le chrono de récup tourne déjà) ── */
          <div className="flex-1 flex flex-col gap-3">
            {step.seconds != null && step.seconds > 0 && (
              <div className="self-center inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[13px] font-bold tabular-nums"
                style={{ border: "1px solid #5aa9e655", background: "rgba(90,169,230,0.1)", color: "#5aa9e6", ...sora }}>
                {mode === "stopped" ? "✅ Récup terminée" : <>😮‍💨 Récup en cours · {fmt(remaining)}</>}
              </div>
            )}

            {lastDone && (lastDone.reps || lastDone.charge) && (
              <div className="rounded-2xl border border-green-500/30 bg-green-500/[0.05] p-3">
                <div className="flex items-center gap-2 text-[13px] font-bold text-green-500"><Check className="h-4 w-4" /> Série validée</div>
                <div className="text-[14px] mt-1">
                  {lastDone.reps && <span className="font-bold">{lastDone.reps}{lastDone.isDuration ? " s" : lastDone.isDistance ? " m" : " reps"}</span>}
                  {lastDone.charge && <span className="text-muted-foreground"> · {lastDone.charge}{/^\d+(\.\d+)?$/.test(lastDone.charge) ? " kg" : ""}</span>}
                </div>
              </div>
            )}

            {step.exName && (
              <div className="text-center -mb-1">
                <h3 className="text-lg font-extrabold uppercase" style={{ color: step.exColor || "#c9944a", ...sora }}>{step.exName}</h3>
                {step.refRpe && <p className="text-[12px] text-muted-foreground">Effort visé : RPE {step.refRpe}</p>}
              </div>
            )}
            <div className="bg-[#141414] border border-white/10 rounded-2xl p-4 space-y-3">
              <div className="flex items-baseline justify-between">
                <span className="text-[15px] font-semibold">RPE ressenti</span>
                <span className="text-[12px] text-[#f59e0b] font-medium">obligatoire</span>
              </div>
              {rpeRows.map((row) => {
                const acked = rpeAck[row.id];
                return (
                  <div key={row.id} className="space-y-1.5">
                    {row.label && (
                      <div className="flex items-center gap-2 text-sm font-semibold">
                        {row.color && <span className="h-2.5 w-2.5 rounded-full" style={{ background: row.color }} />}
                        <span className="truncate">{row.label}</span>
                        {acked != null && <span className="text-xs text-green-500 font-medium">✓ RPE {acked}</span>}
                      </div>
                    )}
                    <div className="grid grid-cols-5 gap-2">
                      {[1,2,3,4,5,6,7,8,9,10].map((v) => {
                        const c = RPE_COLOR(v); const picked = acked === v;
                        return (
                          <button key={v} onClick={() => pickRpe(v, row.id)} className="h-10 rounded-lg text-base font-bold active:scale-95 transition-transform"
                            style={{ border: `${picked ? 2 : 1}px solid ${picked ? c : c + "66"}`, background: `${c}${picked ? "33" : "1f"}`, color: c, ...sora }}>{v}</button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {step.onComment && CommentField}
            {err && <p className="text-[13px] text-[#e56464] font-medium text-center">{err}</p>}
            <div className="flex-1" />
          </div>
        ) : isRecup && step.endOfExercise ? (
          /* ── Fin d'exercice / de superset : transition, sans récup ── */
          <div className="flex-1 flex flex-col justify-center gap-6 text-center">
            <div>
              <div className="text-[56px] leading-none">👏</div>
              <div className="mt-3 text-[15px] font-bold uppercase tracking-wide text-[#52b788]" style={sora}>
                {step.doneLabel ? "Superset terminé" : "Exercice terminé"}
              </div>
              <h2 className="mt-1 text-3xl font-extrabold uppercase leading-tight" style={{ color: step.exColor || "#c9944a", ...sora }}>
                {step.doneLabel || step.exName}
              </h2>
              {step.onRpe && Object.keys(rpeAck).length > 0 && (
                <div className="mt-2 text-[14px] text-green-500 font-semibold">✓ RPE {Object.values(rpeAck).join(" · ")} enregistrée</div>
              )}
            </div>
            {step.nextLabel && (
              <div className="rounded-3xl bg-[#141414] border-2 border-[#c9944a55] px-5 py-6">
                <div className="text-[13px] font-bold uppercase tracking-wide text-muted-foreground">On passe à</div>
                <div className="mt-2 text-[32px] font-extrabold uppercase leading-tight text-white" style={sora}>{step.nextLabel}</div>
              </div>
            )}
          </div>
        ) : (
          /* ── Écran 2 : récup (chrono plein écran, enchaîne seul à la fin) ── */
          <div className="flex-1 flex flex-col justify-center gap-4">
            <div className="bg-[#141414] rounded-3xl p-7 text-center" style={{ border: "2px solid #5aa9e655" }}>
              <div className="font-extrabold tabular-nums leading-none text-[72px]" style={sora}>{fmt(remaining)}</div>
              <div className="text-2xl font-extrabold text-[#5aa9e6] mt-3">{mode === "stopped" ? "💪 C'est reparti" : "😮‍💨 Récupère"}</div>
              {step.seconds != null && step.seconds > 0 && mode !== "stopped" && (
                <div className="h-2 bg-white/10 rounded-full overflow-hidden mt-4">
                  <div className="h-full rounded-full bg-[#5aa9e6]" style={{ width: `${((step.seconds - remaining) / step.seconds) * 100}%` }} />
                </div>
              )}
            </div>
            {step.nextLabel && (
              <div className="text-[14px] text-muted-foreground text-center">Ensuite : <span className="font-semibold text-white">{step.nextLabel}</span></div>
            )}
            {step.nextPreview && (
              <div className="text-[12px] font-semibold text-center" style={{ color: /identique/i.test(step.nextPreview) ? "#52b788" : "#f59e0b" }}>{step.nextPreview}</div>
            )}
            {step.onRpe && Object.keys(rpeAck).length > 0 && (
              <div className="text-center text-[13px] text-green-500 font-semibold">
                ✓ RPE {Object.values(rpeAck).join(" · ")} enregistrée{comment.trim() ? " · commentaire envoyé" : ""}
              </div>
            )}
            {!step.onRpe && lastDone && (lastDone.reps || lastDone.charge) && (
              <div className="text-center text-[13px] text-green-500 font-semibold">
                ✓ Série validée
                {lastDone.reps && <> · {lastDone.reps}{lastDone.isDuration ? " s" : lastDone.isDistance ? " m" : " reps"}</>}
                {lastDone.charge && <> · {lastDone.charge}{/^\d+(\.\d+)?$/.test(lastDone.charge) ? " kg" : ""}</>}
              </div>
            )}
            {/* Revoir la démo pendant la récup (n'interrompt pas le chrono) */}
            {step.videoUrl && (
              <div className="text-center">
                <ExerciseVideoDialog url={step.videoUrl} title={step.exName}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[13px] font-bold"
                  style={{ border: "1px solid #c9944a55", background: "rgba(201,148,74,0.1)", color: "#c9944a", ...sora }}
                >
                  <Video className="h-4 w-4" /> Revoir la démo
                </ExerciseVideoDialog>
              </div>
            )}
          </div>
        )}

        {/* Actions */}
        <div className="space-y-2 pb-1">
          {step.type === "intro" ? (
            <>
              <button onClick={goNext} className="w-full h-16 rounded-2xl border-0 bg-[#52b788] text-[#06281c] text-xl font-extrabold flex items-center justify-center gap-2.5" style={sora}>
                <Play className="h-6 w-6" strokeWidth={2.6} /> Commencer
              </button>
              {step.onDefer && (
                <button onClick={() => step.onDefer?.()} className="w-full h-12 rounded-xl text-[15px] font-bold flex items-center justify-center gap-2"
                  style={{ border: "1px solid #e8974a55", background: "rgba(232,151,74,0.08)", color: "#e8974a", ...sora }}>
                  <ChevronRight className="h-[18px] w-[18px]" /> Machine prise — faire plus tard
                </button>
              )}
            </>
          ) : step.type === "work" ? (
            <>
              {isWorkDur && mode === "idle" ? (
                <button onClick={beginEffort} className="w-full h-16 rounded-2xl border-0 bg-[#52b788] text-[#06281c] text-xl font-extrabold flex items-center justify-center gap-2.5" style={sora}>
                  <Play className="h-6 w-6" strokeWidth={2.6} /> Je suis prêt
                </button>
              ) : (
                <>
                  <div className="flex gap-3">
                    {isWorkDur && (mode === "run" || mode === "paused") && (
                      <button onClick={() => setMode((m) => (m === "run" ? "paused" : "run"))} className="flex-1 h-16 rounded-2xl border border-white/15 bg-[#161616] font-bold flex items-center justify-center gap-2" style={sora}>
                        {mode === "run" ? <><Pause className="h-5 w-5" /> Pause</> : <><Play className="h-5 w-5" /> Reprendre</>}
                      </button>
                    )}
                    <button onClick={doneWork} className="flex-1 h-16 rounded-2xl border-0 bg-[#52b788] text-[#06281c] text-xl font-extrabold flex items-center justify-center gap-2.5" style={sora}>
                      <Check className="h-6 w-6" strokeWidth={2.6} /> C'est fait
                    </button>
                  </div>
                  {!showEdit && (
                    <button onClick={() => setShowEdit(true)} className="w-full h-12 rounded-xl border border-white/15 bg-[#161616] text-[14px] font-bold flex items-center justify-center gap-2" style={sora}>
                      <Pencil className="h-[17px] w-[17px]" /> Fait, mais modifié
                    </button>
                  )}
                </>
              )}
              {step.onDefer && (
                <button onClick={() => step.onDefer?.()} className="w-full h-12 rounded-xl text-[15px] font-bold flex items-center justify-center gap-2"
                  style={{ border: "1px solid #e8974a55", background: "rgba(232,151,74,0.08)", color: "#e8974a", ...sora }}>
                  <ChevronRight className="h-[18px] w-[18px]" /> Machine prise — faire cet exo plus tard
                </button>
              )}
              {step.onSkipSerie && (
                <button onClick={skipSerie} className="w-full h-11 rounded-xl text-[14px] font-semibold flex items-center justify-center gap-2 text-muted-foreground"
                  style={{ border: "1px solid rgba(255,255,255,0.12)", background: "#161616", ...sora }}>
                  <X className="h-[17px] w-[17px]" /> Je n'ai pas fait cette série
                </button>
              )}
              {step.onSkip && (
                <button onClick={skipWork} className="w-full h-12 rounded-xl text-[15px] font-bold flex items-center justify-center gap-2"
                  style={{ border: "1px solid #e5646455", background: "rgba(229,100,100,0.08)", color: "#e56464", ...sora }}>
                  <X className="h-[18px] w-[18px]" /> Pas fait — prévenir le coach
                </button>
              )}
            </>
          ) : showRpeScreen ? (
            <button onClick={validateRpe} className="w-full h-16 rounded-2xl border-0 text-lg font-extrabold flex items-center justify-center gap-2"
              style={{ background: rpeComplete ? "#c9944a" : "#3a3a2a", color: rpeComplete ? "#1a1a1a" : "#8a8a7a", ...sora }}>
              <Check className="h-5 w-5" strokeWidth={2.4} /> Valider
            </button>
          ) : isRecup && step.endOfExercise ? (
            <button onClick={continueRecup} className="w-full h-16 rounded-2xl border-0 bg-[#c9944a] text-[#1a1a1a] text-xl font-extrabold flex items-center justify-center gap-2" style={sora}>
              Suivant <ChevronRight className="h-6 w-6" strokeWidth={2.6} />
            </button>
          ) : restRunning ? (
            <button onClick={continueRecup} className="w-full h-12 rounded-xl border border-white/15 bg-[#161616] text-[15px] font-bold text-muted-foreground flex items-center justify-center gap-2" style={sora}>
              Passer la récup <ChevronRight className="h-[18px] w-[18px]" />
            </button>
          ) : (
            <button onClick={continueRecup} className="w-full h-16 rounded-2xl border-0 bg-[#c9944a] text-[#1a1a1a] text-lg font-extrabold flex items-center justify-center gap-2" style={sora}>
              Continuer <ChevronRight className="h-5 w-5" strokeWidth={2.4} />
            </button>
          )}
        </div>
      </div>
    </div>,
    portalEl ?? document.body
  );
}
