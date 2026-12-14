import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { ArrowRight, CheckCircle2, Flag } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getMesoTransition, type MesoSummary, type MesoTransition } from "@/lib/mesoTransition";

const formatRange = (m: MesoSummary) =>
  `${format(parseISO(m.start_date), "d MMM", { locale: fr })} → ${format(parseISO(m.end_date), "d MMM yyyy", { locale: fr })}`;

const dismissKeyOf = (athleteId: string, m: MesoSummary) => `meso-ended-${athleteId}-${m.id}-${m.end_date}`;

function MesoRow({ meso }: { meso: MesoSummary }) {
  return (
    <div className="rounded-lg border border-border border-l-4 p-3" style={{ borderLeftColor: meso.color || undefined }}>
      <p className="text-sm font-semibold text-foreground">{meso.name}</p>
      <p className="text-xs text-muted-foreground">{formatRange(meso)}</p>
      {meso.objective && <p className="mt-1 text-xs text-foreground/80">{meso.objective}</p>}
    </div>
  );
}

/**
 * Rappel de fin de mésocycle, affiché à l'arrivée sur la page de l'athlète dès le
 * lendemain de la fin du méso, jusqu'à ce que le coach le ferme.
 */
export function MesoTransitionDialog({ athleteId, athleteName, onGoToObjectives }: {
  athleteId: string;
  athleteName: string;
  onGoToObjectives: () => void;
}) {
  const [transition, setTransition] = useState<MesoTransition | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setOpen(false);
    (async () => {
      const { data, error } = await supabase
        .from("mesocycles")
        .select("id, name, start_date, end_date, color, objective")
        .eq("athlete_id", athleteId);
      if (cancelled) return;
      if (error) {
        console.error("Erreur lors du chargement du rappel de mésocycle:", error);
        return;
      }
      const next = getMesoTransition((data || []) as unknown as MesoSummary[], format(new Date(), "yyyy-MM-dd"));
      if (!next) return;
      try { if (localStorage.getItem(dismissKeyOf(athleteId, next.finished))) return; } catch { /* ignore */ }
      setTransition(next);
      setOpen(true);
    })();
    return () => { cancelled = true; };
  }, [athleteId]);

  if (!transition) return null;
  const { finished, current, upcoming } = transition;

  const dismiss = () => {
    try { localStorage.setItem(dismissKeyOf(athleteId, finished), "1"); } catch { /* ignore */ }
    setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) dismiss(); }}>
      <DialogContent className="max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Flag className="h-5 w-5 text-primary" />
            Mésocycle terminé — {athleteName}
          </DialogTitle>
          <DialogDescription>Pense à faire le bilan et à vérifier les objectifs du cycle.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <section className="space-y-1.5">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <CheckCircle2 className="h-4 w-4 text-green-500" /> Terminé
            </p>
            <MesoRow meso={finished} />
          </section>
          <section className="space-y-1.5">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <ArrowRight className="h-4 w-4 text-primary" /> {upcoming ? "Prochain mésocycle" : "Nouveau mésocycle"}
            </p>
            {current || upcoming
              ? <MesoRow meso={(current || upcoming)!} />
              : <p className="text-sm text-muted-foreground">Aucun mésocycle prévu pour la suite.</p>}
          </section>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => { dismiss(); onGoToObjectives(); }}>Voir les objectifs</Button>
          <Button onClick={dismiss}>C'est noté</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
