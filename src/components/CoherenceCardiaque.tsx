import { useState, useEffect, useRef, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Collapsible, CollapsibleContent, CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Wind, Timer, Play, Pause, RotateCcw,
  ChevronUp, ChevronDown, Volume2, VolumeX,
} from "lucide-react";
import { useWakeLock } from "@/hooks/useWakeLock";
import { enableMixableAudioSession } from "@/lib/audioSession";

type BreathPhase = "preparation" | "inhale" | "holdIn" | "exhale" | "holdOut" | "finished";

interface Settings {
  inhaleDuration: number;
  holdInDuration: number;
  exhaleDuration: number;
  holdOutDuration: number;
  totalDuration: number;
  preparationDelay: number;
  soundEnabled: boolean;
}

const DEFAULTS: Settings = {
  inhaleDuration: 5,
  holdInDuration: 0,
  exhaleDuration: 5,
  holdOutDuration: 0,
  totalDuration: 5,
  preparationDelay: 3,
  soundEnabled: true,
};

const PHASE_LABELS: Record<BreathPhase, string> = {
  preparation: "Préparation",
  inhale: "Inspirez",
  holdIn: "Retenez",
  exhale: "Expirez",
  holdOut: "Retenez",
  finished: "Terminé",
};

const PHASE_COLORS: Record<BreathPhase, string> = {
  preparation: "text-muted-foreground",
  inhale: "text-blue-500",
  holdIn: "text-purple-500",
  exhale: "text-green-500",
  holdOut: "text-orange-500",
  finished: "text-primary",
};

export function CoherenceCardiaque({ onBack }: { onBack: () => void }) {
  const [settings, setSettings] = useState<Settings>(() => {
    const saved = localStorage.getItem("meditation-settings");
    return saved ? { ...DEFAULTS, ...JSON.parse(saved) } : DEFAULTS;
  });
  const [isRunning, setIsRunning] = useState(false);
  const [currentPhase, setCurrentPhase] = useState<BreathPhase>("preparation");
  const [phaseTimeRemaining, setPhaseTimeRemaining] = useState(0);
  const [totalTimeRemaining, setTotalTimeRemaining] = useState(0);
  const [cycleCount, setCycleCount] = useState(0);
  const [breathOpen, setBreathOpen] = useState(true);
  const [sessionOpen, setSessionOpen] = useState(true);
  const audioContextRef = useRef<AudioContext | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useWakeLock(isRunning);

  useEffect(() => {
    localStorage.setItem("meditation-settings", JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    enableMixableAudioSession();
    audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
    return () => { audioContextRef.current?.close(); };
  }, []);

  const playBowlSound = useCallback((baseFrequency: number, duration: number = 4) => {
    if (!settings.soundEnabled || !audioContextRef.current) return;
    const ctx = audioContextRef.current;
    if (ctx.state === "suspended") ctx.resume();
    const harmonics = [
      { ratio: 1, gain: 0.06 },
      { ratio: 2.0, gain: 0.03 },
      { ratio: 3.0, gain: 0.015 },
    ];
    harmonics.forEach(({ ratio, gain }) => {
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(baseFrequency * 3, ctx.currentTime);
      filter.Q.setValueAtTime(0.5, ctx.currentTime);
      const vibrato = ctx.createOscillator();
      const vibratoGain = ctx.createGain();
      vibrato.frequency.setValueAtTime(2 + Math.random() * 0.5, ctx.currentTime);
      vibratoGain.gain.setValueAtTime(baseFrequency * ratio * 0.001, ctx.currentTime);
      vibrato.connect(vibratoGain);
      vibratoGain.connect(osc.frequency);
      osc.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(ctx.destination);
      osc.type = "sine";
      osc.frequency.setValueAtTime(baseFrequency * ratio, ctx.currentTime);
      const attackTime = 0.4;
      const decayStart = ctx.currentTime + attackTime;
      const endTime = ctx.currentTime + duration;
      gainNode.gain.setValueAtTime(0, ctx.currentTime);
      gainNode.gain.linearRampToValueAtTime(gain, decayStart);
      gainNode.gain.setTargetAtTime(0, decayStart, (duration - attackTime) / 5);
      osc.start(ctx.currentTime);
      vibrato.start(ctx.currentTime);
      osc.stop(endTime + 0.5);
      vibrato.stop(endTime + 0.5);
    });
  }, [settings.soundEnabled]);

  const playPhaseSound = useCallback((phase: BreathPhase) => {
    switch (phase) {
      case "inhale": playBowlSound(220, 5); break;
      case "holdIn": playBowlSound(280, 3); break;
      case "exhale": playBowlSound(180, 5); break;
      case "holdOut": playBowlSound(150, 3); break;
      case "finished":
        playBowlSound(180, 6);
        setTimeout(() => playBowlSound(220, 6), 500);
        setTimeout(() => playBowlSound(260, 6), 1000);
        break;
    }
  }, [playBowlSound]);

  const getCycleDuration = useCallback(() =>
    settings.inhaleDuration + settings.holdInDuration + settings.exhaleDuration + settings.holdOutDuration,
  [settings]);

  const getNextPhase = useCallback((current: BreathPhase): BreathPhase => {
    switch (current) {
      case "preparation": return "inhale";
      case "inhale": return settings.holdInDuration > 0 ? "holdIn" : "exhale";
      case "holdIn": return "exhale";
      case "exhale": return settings.holdOutDuration > 0 ? "holdOut" : "inhale";
      case "holdOut": return "inhale";
      default: return "inhale";
    }
  }, [settings]);

  const getPhaseDuration = useCallback((phase: BreathPhase): number => {
    switch (phase) {
      case "preparation": return settings.preparationDelay;
      case "inhale": return settings.inhaleDuration;
      case "holdIn": return settings.holdInDuration;
      case "exhale": return settings.exhaleDuration;
      case "holdOut": return settings.holdOutDuration;
      default: return 0;
    }
  }, [settings]);

  const startMeditation = useCallback(() => {
    setIsRunning(true);
    setCycleCount(0);
    const startPhase = settings.preparationDelay > 0 ? "preparation" : "inhale";
    setCurrentPhase(startPhase);
    setPhaseTimeRemaining(getPhaseDuration(startPhase));
    setTotalTimeRemaining(settings.totalDuration * 60);
    if (startPhase === "inhale") playPhaseSound("inhale");
  }, [settings, getPhaseDuration, playPhaseSound]);

  const resetMeditation = useCallback(() => {
    setIsRunning(false);
    setCurrentPhase("preparation");
    setPhaseTimeRemaining(0);
    setTotalTimeRemaining(0);
    setCycleCount(0);
  }, []);

  useEffect(() => {
    if (!isRunning) {
      if (intervalRef.current) { clearInterval(intervalRef.current); intervalRef.current = null; }
      return;
    }
    intervalRef.current = setInterval(() => {
      setTotalTimeRemaining(prev => {
        if (prev <= 1) {
          setIsRunning(false);
          setCurrentPhase("finished");
          playPhaseSound("finished");
          return 0;
        }
        return prev - 1;
      });
      setPhaseTimeRemaining(prev => {
        if (prev <= 1) {
          setCurrentPhase(current => {
            const next = getNextPhase(current);
            if (next === "inhale" && current !== "preparation") setCycleCount(c => c + 1);
            playPhaseSound(next);
            setPhaseTimeRemaining(getPhaseDuration(next));
            return next;
          });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [isRunning, getNextPhase, getPhaseDuration, playPhaseSound]);

  const formatTime = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setSettings(prev => ({ ...prev, [key]: value }));

  const breathScale = (() => {
    if (!isRunning || currentPhase === "preparation" || currentPhase === "finished") return 0.5;
    const dur = getPhaseDuration(currentPhase);
    const progress = 1 - (phaseTimeRemaining / dur);
    if (currentPhase === "inhale") return 0.5 + progress * 0.5;
    if (currentPhase === "exhale") return 1.0 - progress * 0.5;
    return currentPhase === "holdIn" ? 1.0 : 0.5;
  })();

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      {/* Timer */}
      {(isRunning || currentPhase === "finished") && (
        <Card className="border-2 border-primary/20">
          <CardContent className="py-8">
            <div className="flex flex-col items-center space-y-6">
              <div className="relative w-48 h-48 flex items-center justify-center">
                <div
                  className="absolute rounded-full bg-primary/20 transition-transform duration-1000 ease-in-out"
                  style={{ width: "100%", height: "100%", transform: `scale(${breathScale})` }}
                />
                <div className="relative z-10 text-center">
                  <p className={`text-2xl font-bold ${PHASE_COLORS[currentPhase]}`}>
                    {PHASE_LABELS[currentPhase]}
                  </p>
                  {currentPhase !== "finished" && (
                    <p className="text-4xl font-mono font-bold mt-2">{phaseTimeRemaining}</p>
                  )}
                </div>
              </div>
              <div className="flex gap-8 text-center">
                <div>
                  <p className="text-sm text-muted-foreground">Temps restant</p>
                  <p className="text-2xl font-mono font-bold">{formatTime(totalTimeRemaining)}</p>
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Cycles</p>
                  <p className="text-2xl font-mono font-bold">{cycleCount}</p>
                </div>
              </div>
              <div className="flex gap-3">
                {currentPhase === "finished" ? (
                  <Button onClick={resetMeditation} size="lg">
                    <RotateCcw className="h-5 w-5 mr-2" />
                    Nouvelle session
                  </Button>
                ) : (
                  <>
                    {isRunning ? (
                      <Button onClick={() => setIsRunning(false)} variant="secondary" size="lg">
                        <Pause className="h-5 w-5 mr-2" />Pause
                      </Button>
                    ) : (
                      <Button onClick={() => setIsRunning(true)} size="lg">
                        <Play className="h-5 w-5 mr-2" />Reprendre
                      </Button>
                    )}
                    <Button onClick={resetMeditation} variant="outline" size="lg">
                      <RotateCcw className="h-5 w-5" />
                    </Button>
                  </>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Settings */}
      {!isRunning && currentPhase !== "finished" && (
        <>
          <Collapsible open={breathOpen} onOpenChange={setBreathOpen}>
            <Card>
              <CollapsibleTrigger asChild>
                <CardHeader className="cursor-pointer hover:bg-muted/50 transition-colors">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Wind className="h-5 w-5 text-primary" />
                      <CardTitle className="text-lg">Cycle de respiration</CardTitle>
                    </div>
                    {breathOpen ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                  </div>
                </CardHeader>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <CardContent className="space-y-6">
                  {[
                    { key: "inhaleDuration" as const, label: "Durée d'inspiration" },
                    { key: "holdInDuration" as const, label: "Apnée après inspiration" },
                    { key: "exhaleDuration" as const, label: "Durée d'expiration" },
                    { key: "holdOutDuration" as const, label: "Apnée après expiration" },
                  ].map(({ key, label }) => (
                    <div key={key} className="space-y-3">
                      <Label>{label}</Label>
                      <div className="flex items-center gap-4">
                        <span className="text-sm text-muted-foreground w-12">0 s</span>
                        <Slider
                          value={[settings[key]]}
                          onValueChange={([v]) => update(key, v)}
                          min={key.includes("hold") ? 0 : 2}
                          max={10}
                          step={0.5}
                          className="flex-1"
                        />
                        <span className="text-sm text-muted-foreground w-12">10 s</span>
                      </div>
                      <p className="text-center text-sm font-medium text-primary">{(settings[key] as number).toFixed(1)} s</p>
                    </div>
                  ))}
                </CardContent>
              </CollapsibleContent>
            </Card>
          </Collapsible>

          <Collapsible open={sessionOpen} onOpenChange={setSessionOpen}>
            <Card>
              <CollapsibleTrigger asChild>
                <CardHeader className="cursor-pointer hover:bg-muted/50 transition-colors">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Timer className="h-5 w-5 text-primary" />
                      <CardTitle className="text-lg">Séance</CardTitle>
                    </div>
                    {sessionOpen ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                  </div>
                </CardHeader>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <CardContent className="space-y-6">
                  <div className="space-y-3">
                    <Label>Durée totale</Label>
                    <div className="flex items-center gap-4">
                      <span className="text-sm text-muted-foreground w-12">1 min</span>
                      <Slider
                        value={[settings.totalDuration]}
                        onValueChange={([v]) => update("totalDuration", v)}
                        min={1} max={20} step={1} className="flex-1"
                      />
                      <span className="text-sm text-muted-foreground w-12">20 min</span>
                    </div>
                    <p className="text-center text-sm font-medium text-primary">{settings.totalDuration} min</p>
                  </div>
                  <div className="space-y-3">
                    <Label>Délai de préparation</Label>
                    <div className="flex items-center gap-4">
                      <span className="text-sm text-muted-foreground w-12">0 s</span>
                      <Slider
                        value={[settings.preparationDelay]}
                        onValueChange={([v]) => update("preparationDelay", v)}
                        min={0} max={10} step={1} className="flex-1"
                      />
                      <span className="text-sm text-muted-foreground w-12">10 s</span>
                    </div>
                    <p className="text-center text-sm font-medium text-primary">{settings.preparationDelay} s</p>
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {settings.soundEnabled
                        ? <Volume2 className="h-5 w-5 text-primary" />
                        : <VolumeX className="h-5 w-5 text-muted-foreground" />}
                      <Label>Sons activés</Label>
                    </div>
                    <Switch checked={settings.soundEnabled} onCheckedChange={v => update("soundEnabled", v)} />
                  </div>
                </CardContent>
              </CollapsibleContent>
            </Card>
          </Collapsible>

          <Button onClick={startMeditation} size="lg" className="w-full py-6 text-lg">
            <Play className="h-6 w-6 mr-2" />
            Commencer la cohérence cardiaque
          </Button>
        </>
      )}
    </div>
  );
}
