import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { RPEExplanationDialog } from "@/components/RPEExplanationDialog";
import { RPEHistoryChartDialog } from "@/components/RPEHistoryChartDialog";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CalendarIcon, Clock, AlertCircle } from "lucide-react";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { cn } from "@/lib/utils";

interface SessionCompletionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onValidate: (data: { date: Date; rpe: number; comment: string; durationMinutes: number; garminLink: string }) => Promise<void>;
  onCancel: () => void;
  sessionName?: string;
  sessionType?: "renfo" | "cardio" | "recup";
  initialDurationSeconds?: number;
  defaultRpe?: number;
}

export function SessionCompletionDialog({
  open,
  onOpenChange,
  onValidate,
  onCancel,
  sessionName,
  sessionType = "renfo",
  initialDurationSeconds = 0,
  defaultRpe,
}: SessionCompletionDialogProps) {
  const [date, setDate] = useState<Date>(new Date());
  const [rpe, setRpe] = useState("");
  const [comment, setComment] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("");
  const [garminLink, setGarminLink] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { toast } = useToast();

  // Calculate initial duration in minutes
  const initialMinutes = Math.floor(initialDurationSeconds / 60);
  const isTimerUsed = initialDurationSeconds >= 1200; // 20 minutes minimum for auto-fill
  const needsManualDuration = initialDurationSeconds < 1200;

  // Reset fields when dialog opens
  useEffect(() => {
    if (open) {
      setDate(new Date());
      // Pré-remplir le RPE avec la moyenne calculée si disponible
      setRpe(defaultRpe != null ? String(defaultRpe) : "");
      setComment("");
      setGarminLink("");
      // Pre-fill duration only if timer was used for at least 20 minutes
      if (isTimerUsed) {
        setDurationMinutes(String(initialMinutes));
      } else {
        setDurationMinutes("");
      }
    }
  }, [open, initialMinutes, isTimerUsed, defaultRpe]);

  const isRpeRequired = sessionType !== "recup";

  const handleValidate = async () => {
    // Validation du RPE obligatoire (sauf pour recup)
    if (isRpeRequired && !rpe.trim()) {
      toast({
        title: "RPE obligatoire",
        description: "Merci de remplir un RPE pour valider la séance",
        variant: "destructive",
      });
      return;
    }

    if (rpe.trim()) {
      const rpeNumber = Number(rpe);

      if (isNaN(rpeNumber)) {
        toast({
          title: "RPE invalide",
          description: "Le RPE doit être un chiffre entre 1 et 10",
          variant: "destructive",
        });
        return;
      }

      if (!Number.isInteger(rpeNumber)) {
        toast({
          title: "RPE invalide",
          description: "Le RPE doit être un chiffre rond entre 1 et 10 (pas de virgule)",
          variant: "destructive",
        });
        return;
      }

      if (rpeNumber < 1 || rpeNumber > 10) {
        toast({
          title: "RPE invalide",
          description: "Le RPE doit être entre 1 et 10",
          variant: "destructive",
        });
        return;
      }
    }

    // Validation de la durée obligatoire
    if (!durationMinutes.trim()) {
      toast({
        title: "Durée obligatoire",
        description: "Merci de renseigner la durée de ta séance",
        variant: "destructive",
      });
      return;
    }

    const durationNumber = Number(durationMinutes);
    if (isNaN(durationNumber) || durationNumber < 1) {
      toast({
        title: "Durée invalide",
        description: "La durée doit être d'au moins 1 minute",
        variant: "destructive",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      await onValidate({
        date,
        rpe: rpe.trim() ? Number(rpe) : 0,
        comment: comment.trim(),
        durationMinutes: Math.round(durationNumber),
        garminLink: (() => { const v = garminLink.trim(); return v && !/^https?:\/\//i.test(v) ? `https://${v}` : v; })(),
      });
    } catch (error) {
      console.error("Erreur validation:", error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancel = () => {
    setDate(new Date());
    setRpe("");
    setComment("");
    setDurationMinutes("");
    setGarminLink("");
    onCancel();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Valider la séance</DialogTitle>
          <DialogDescription>
            {sessionName ? `${sessionName}` : "Renseigne les informations de ta séance"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-4">
          {/* Date picker */}
          <div className="space-y-2">
            <Label>Date de la séance</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "w-full justify-start text-left font-normal",
                    !date && "text-muted-foreground"
                  )}
                >
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {date ? format(date, "PPP", { locale: fr }) : "Sélectionner une date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={date}
                  onSelect={(d) => d && setDate(d)}
                  initialFocus
                  className="pointer-events-auto"
                  locale={fr}
                />
              </PopoverContent>
            </Popover>
          </div>

          {/* Duration */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Label htmlFor="session-duration">
                Durée de la séance (minutes) <span className="text-destructive">*</span>
              </Label>
              <Clock className="h-4 w-4 text-muted-foreground" />
            </div>
            <Input
              id="session-duration"
              type="number"
              inputMode="numeric"
              pattern="[0-9]*"
              min="1"
              max="600"
              step="1"
              placeholder="Ex: 45"
              value={durationMinutes}
              onChange={(e) => {
                const val = e.target.value.replace(/[^0-9]/g, '');
                setDurationMinutes(val);
              }}
            />
            {needsManualDuration && (
              <div className="flex items-start gap-2 text-xs text-amber-600 dark:text-amber-400">
                <AlertCircle className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
                <span>
                  Le chrono n'a pas été utilisé ou la séance était courte. Merci de vérifier la durée réelle.
                </span>
              </div>
            )}
            {isTimerUsed && (
              <p className="text-xs text-muted-foreground">
                Durée enregistrée par le chrono. Tu peux la modifier si besoin.
              </p>
            )}
          </div>

          {/* RPE */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Label htmlFor="session-rpe">
                RPE global (1-10){" "}
                {isRpeRequired ? (
                  <span className="text-destructive">*</span>
                ) : (
                  <span className="text-muted-foreground text-sm font-normal">(optionnel)</span>
                )}
              </Label>
              <RPEExplanationDialog isCardio={sessionType === "cardio"} />
              {(sessionType === "renfo" || sessionType === "cardio") && <RPEHistoryChartDialog />}
            </div>
            <div className="flex gap-2 flex-wrap">
              {[1,2,3,4,5,6,7,8,9,10].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setRpe(String(v))}
                  className={`flex-1 min-w-[2rem] h-9 rounded border text-sm font-bold transition-colors ${
                    Number(rpe) === v
                      ? (v<=3?"border-green-400 bg-green-400/20 text-green-700":v<=6?"border-yellow-400 bg-yellow-400/20 text-yellow-700":v<=8?"border-orange-400 bg-orange-400/20 text-orange-700":"border-red-400 bg-red-400/20 text-red-700")
                      : "border-border bg-secondary text-foreground"
                  }`}
                >{v}</button>
              ))}
            </div>
            {defaultRpe != null && rpe === String(defaultRpe) && (
              <p className="text-xs text-primary/70 flex items-center gap-1">
                ✨ Calculé automatiquement depuis tes retours — modifiable
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Ressenti global de la séance (1 = très facile, 10 = maximum)
            </p>
          </div>

          {/* Comment */}
          <div className="space-y-2">
            <Label htmlFor="session-comment">
              Commentaire <span className="text-muted-foreground text-sm font-normal">(optionnel)</span>
            </Label>
            <Textarea
              id="session-comment"
              placeholder="Comment s'est passée la séance ?"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={3}
            />
          </div>

          {/* Lien Garmin/Strava de la séance — cardio uniquement */}
          {sessionType === "cardio" && (
          <div className="space-y-2">
            <Label htmlFor="session-garmin">
              🔗 Lien Strava (Garmin) de la séance <span className="text-muted-foreground text-sm font-normal">(optionnel)</span>
            </Label>
            <Input
              id="session-garmin"
              type="text"
              inputMode="url"
              placeholder="Colle ici le lien de ta séance Strava (ou Garmin)"
              value={garminLink}
              onChange={(e) => setGarminLink(e.target.value)}
            />
            <a
              href="https://www.strava.com/athlete/training"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Ouvrir mes activités Strava ↗
            </a>
            <p className="text-xs text-muted-foreground">
              Ouvre ton activité, copie le lien de partage et colle-le ici pour ton coach.
            </p>
          </div>
          )}
        </div>

        <DialogFooter className="flex-col sm:flex-row gap-2">
          <Button variant="outline" onClick={handleCancel} disabled={isSubmitting} className="w-full sm:w-auto">
            Annuler
          </Button>
          <Button onClick={handleValidate} disabled={isSubmitting} className="w-full sm:w-auto">
            {isSubmitting ? "Enregistrement..." : "Valider la séance"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
