import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useUserProfile } from "@/hooks/useUserProfile";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Clock, Check, X, User, ChevronRight, Search, Pause, Play, Plus, Trash2, Pin, CreditCard, UserX, MapPin, GripVertical, ArrowDownToLine } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { useNavigate } from "react-router-dom";
import { getWeekNumber, getWeekYear, getWeeksInIsoYear } from "@/lib/weekUtils";
import { PauseReminderDialog } from "@/components/PauseReminderDialog";
import { useAthleteSubscriptionStatus } from "@/hooks/useAthleteSubscriptionStatus";
import { AvailabilityRequestButton } from "@/components/AvailabilityRequestButton";
import { CoachRequestsInbox } from "@/components/CoachRequestsInbox";

interface Athlete {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  date_of_birth: string | null;
  gender: string | null;
  address?: string | null;
  phone?: string | null;
}

interface AthleteRelationship {
  id: string;
  athlete_id: string;
  status: string;
  requested_at: string;
  athlete: Athlete;
  weeksAheadCount?: number; // 0 = semaine courante seulement, 1 = +1 semaine d'avance, etc.
  display_order?: number;
  validated_week?: string | null; // semaine « validée » à la main, sans séance
  manualDone?: boolean;
  priority_week?: string | null; // format "YYYY-WNN", prioritaire pour cette semaine
  client_address?: string | null;
  client_phone?: string | null;
}

interface ExternalClient {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  address: string | null;
  phone: string | null;
  is_active: boolean;
}

export default function MesClients() {
  const { profile } = useUserProfile();
  const navigate = useNavigate();
  const firstName = profile?.first_name || "Coach";
  const [pendingRequests, setPendingRequests] = useState<AthleteRelationship[]>([]);
  const [approvedAthletes, setApprovedAthletes] = useState<AthleteRelationship[]>([]);
  const [pausedAthletes, setPausedAthletes] = useState<AthleteRelationship[]>([]);
  const [externalClients, setExternalClients] = useState<ExternalClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [progFilter, setProgFilter] = useState<"tous" | "todo" | "ok" | "ahead">("tous");
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [showAddExternalDialog, setShowAddExternalDialog] = useState(false);
  const [newExternalFirstName, setNewExternalFirstName] = useState("");
  const [newExternalLastName, setNewExternalLastName] = useState("");
  const [newExternalEmail, setNewExternalEmail] = useState("");
  const [newExternalAddress, setNewExternalAddress] = useState("");
  const [newExternalPhone, setNewExternalPhone] = useState("");
  const [showContactDialog, setShowContactDialog] = useState(false);
  const [contactTarget, setContactTarget] = useState<{ type: "athlete" | "external"; id: string; name: string } | null>(null);
  const [contactAddress, setContactAddress] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [showPauseDialog, setShowPauseDialog] = useState(false);
  const [selectedAthleteForPause, setSelectedAthleteForPause] = useState<AthleteRelationship | null>(null);
  const { statuses: subscriptionStatuses } = useAthleteSubscriptionStatus(profile?.id);

  useEffect(() => {
    if (profile?.id) {
      loadRelationships();
    }
  }, [profile]);

  const loadRelationships = async () => {
    if (!profile?.id) return;

    setLoading(true);

    // 1) Récupère les relations sans jointure pour éviter les blocages RLS
    const [{ data: pendingRels, error: pendingError }, { data: approvedRels, error: approvedError }, { data: pausedRels, error: pausedError }] = await Promise.all([
      supabase
        .from("coach_athlete_relationships")
        .select("id, athlete_id, status, requested_at")
        .eq("coach_id", profile.id)
        .eq("status", "pending")
        .order("requested_at", { ascending: false }),
      supabase
        .from("coach_athlete_relationships")
        .select("id, athlete_id, status, requested_at, display_order, priority_week, client_address, client_phone")
        .eq("coach_id", profile.id)
        .eq("status", "approved")
        .order("display_order", { ascending: true })
        .order("requested_at", { ascending: false }),
      supabase
        .from("coach_athlete_relationships")
        .select("id, athlete_id, status, requested_at, client_address, client_phone")
        .eq("coach_id", profile.id)
        .eq("status", "paused")
        .order("requested_at", { ascending: false }),
    ]);

    console.log("Relations chargées:", { pendingRels, approvedRels, pausedRels, pendingError, approvedError, pausedError });

    // Validations manuelles : requête à part, pour que la liste reste affichée
    // même si la colonne n'existe pas encore en base.
    const { data: validatedRels, error: validatedError } = await supabase
      .from("coach_athlete_relationships")
      .select("id, validated_week" as any)
      .eq("coach_id", profile.id)
      .eq("status", "approved");
    if (validatedError) console.warn("validated_week indisponible:", validatedError.message);
    const validatedMap = new Map(((validatedRels as any[]) || []).map((r) => [r.id, r.validated_week]));

    // 2) Charge les profils des athlètes concernés en une seule requête
    const athleteIds = Array.from(
      new Set([...(pendingRels || []), ...(approvedRels || []), ...(pausedRels || [])].map((r) => r.athlete_id))
    );

    let athletesMap = new Map<string, Athlete>();
    if (athleteIds.length > 0) {
      const { data: athletes, error: athletesError } = await supabase
        .from("user_profiles")
        .select("id, first_name, last_name, email, date_of_birth, gender, address, phone")
        .in("id", athleteIds);

      console.log("Profils chargés:", { 
        athleteIds: athleteIds.length, 
        athletesLoaded: athletes?.length,
        athletesError,
        pausedIds: (pausedRels || []).map(r => r.athlete_id)
      });

      if (athletes) {
        athletesMap = new Map(athletes.map((a) => [a.id, a as Athlete]));
      }
    }

    // 3) Compter combien de semaines sont programmées à partir de la semaine en cours
    const currentWeek = getWeekNumber(new Date());
    const currentYear = getWeekYear(new Date());
    
    const athleteWeeksAheadMap = new Map<string, number>();
    if ((approvedRels || []).length > 0) {
      const approvedAthleteIds = (approvedRels || []).map((r) => r.athlete_id);
      
      // Récupérer toutes les semaines validées >= semaine courante (jusqu'à 12 semaines)
      const { data: weeks } = await supabase
        .from("training_weeks")
        .select("athlete_id, week_number, year")
        .in("athlete_id", approvedAthleteIds)
        .eq("validated", true);

      if (weeks) {
        // Grouper par athlète et compter les semaines consécutives à partir de la semaine courante
        const athleteWeeks = new Map<string, { week: number; year: number }[]>();
        
        weeks.forEach((w) => {
          const existing = athleteWeeks.get(w.athlete_id) || [];
          existing.push({ week: w.week_number, year: w.year });
          athleteWeeks.set(w.athlete_id, existing);
        });

        athleteWeeks.forEach((weeksData, athleteId) => {
          // Filtrer les semaines >= semaine courante
          const futureWeeks = weeksData.filter((w) => {
            if (w.year > currentYear) return true;
            if (w.year === currentYear && w.week >= currentWeek) return true;
            return false;
          });

          // Compter les semaines consécutives à partir de la semaine courante
          let consecutiveCount = 0;
          for (let i = 0; i < 12; i++) {
            let targetWeek = currentWeek + i;
            let targetYear = currentYear;
            
            // Gérer le passage d'année (52 ou 53 semaines)
            if (targetWeek > getWeeksInIsoYear(currentYear)) {
              targetWeek = targetWeek - getWeeksInIsoYear(currentYear);
              targetYear = currentYear + 1;
            }

            const hasWeek = futureWeeks.some(
              (w) => w.week === targetWeek && w.year === targetYear
            );

            if (hasWeek) {
              consecutiveCount++;
            } else {
              break; // Arrêter au premier trou
            }
          }

          // weeksAheadCount = nombre de semaines d'avance (0 = seulement semaine courante, 1 = +1, etc.)
          if (consecutiveCount > 0) {
            athleteWeeksAheadMap.set(athleteId, consecutiveCount - 1);
          }
        });
      }
    }

    // 4) Recompose les objets avec le profil
    const pendingWithProfiles = (pendingRels || [])
      .map((r) => ({ ...r, athlete: athletesMap.get(r.athlete_id)! }))
      .filter((r) => !!r.athlete) as AthleteRelationship[];

    const approvedWithProfiles = (approvedRels || [])
      .map((r) => ({ 
        ...r, 
        athlete: athletesMap.get(r.athlete_id)!,
        validated_week: validatedMap.get(r.id) ?? null,
        weeksAheadCount: athleteWeeksAheadMap.get(r.athlete_id)
      }))
      .filter((r) => !!r.athlete) as AthleteRelationship[];

    const pausedWithProfiles = (pausedRels || []).map((r) => {
      const athlete = athletesMap.get(r.athlete_id) || {
        id: r.athlete_id,
        first_name: "Athlète",
        last_name: "",
        email: "",
        date_of_birth: null,
        gender: null,
      };

      return { ...r, athlete } as AthleteRelationship;
    });

    // 5) Charger les clients externes
    const { data: externalClientsData } = await supabase
      .from("external_clients")
      .select("id, first_name, last_name, email, address, phone, is_active")
      .eq("coach_id", profile.id)
      .order("last_name", { ascending: true })
      .order("first_name", { ascending: true });

    setPendingRequests(pendingWithProfiles);
    setApprovedAthletes(approvedWithProfiles);
    setPausedAthletes(pausedWithProfiles);
    setExternalClients(externalClientsData || []);
    setLoading(false);
  };

  const handleResponse = async (relationshipId: string, status: "approved" | "rejected") => {
    try {
      const { error } = await supabase
        .from("coach_athlete_relationships")
        .update({
          status,
          responded_at: new Date().toISOString(),
        })
        .eq("id", relationshipId);

      if (error) throw error;

      // À l'acceptation, marquer aussi le profil comme approuvé (sinon l'athlète
      // reste bloqué sur la page « en attente / réactiver »). Cas notamment d'une
      // réactivation après suppression.
      if (status === "approved") {
        const athleteId = pendingRequests.find((r) => r.id === relationshipId)?.athlete_id;
        if (athleteId) {
          const { error: approveErr } = await supabase
            .rpc("approve_athlete", { p_athlete_id: athleteId, p_approved: true });
          if (approveErr) console.error("approve_athlete:", approveErr);
        }
      }

      toast.success(
        status === "approved"
          ? "Demande acceptée ! Tu peux maintenant suivre cet athlète."
          : "Demande refusée"
      );

      await loadRelationships();
    } catch (error: any) {
      toast.error("Erreur lors du traitement de la demande");
      console.error(error);
    }
  };

  const handlePauseClick = (relationship: AthleteRelationship) => {
    if (relationship.status === "paused") {
      // Réactivation directe sans dialog
      handleReactivate(relationship.id);
    } else {
      // Mise en pause: afficher le dialog
      setSelectedAthleteForPause(relationship);
      setShowPauseDialog(true);
    }
  };

  const handleReactivate = async (relationshipId: string) => {
    try {
      // Trouver l'athlète correspondant pour mettre à jour son profil
      const relationship = pausedAthletes.find(r => r.id === relationshipId);
      
      const { error } = await supabase
        .from("coach_athlete_relationships")
        .update({ status: "approved", reminder_date: null })
        .eq("id", relationshipId);

      if (error) {
        console.error("Erreur SQL détaillée:", error);
        toast.error(`Erreur: ${error.message}`);
        return;
      }

      // Mettre à jour approved = true via RPC sécurisée (H-6)
      if (relationship) {
        const { error: profileError } = await supabase
          .rpc("approve_athlete", { p_athlete_id: relationship.athlete_id, p_approved: true });

        if (profileError) {
          console.error("Erreur mise à jour profil:", profileError);
        }
      }

      toast.success("Athlète réactivé");
      await loadRelationships();
    } catch (error: any) {
      console.error("Erreur lors de la réactivation:", error);
      toast.error(`Erreur: ${error.message || "Impossible de réactiver"}`);
    }
  };

  const handlePauseConfirm = async (reminderDate: Date | null) => {
    if (!selectedAthleteForPause) return;

    try {
      // Utiliser format pour éviter le décalage de fuseau horaire avec toISOString
      const formatDateForDB = (date: Date) => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
      };

      const updateData: { status: string; reminder_date: string | null } = {
        status: "paused",
        reminder_date: reminderDate ? formatDateForDB(reminderDate) : null,
      };

      const { error } = await supabase
        .from("coach_athlete_relationships")
        .update(updateData)
        .eq("id", selectedAthleteForPause.id);

      if (error) {
        console.error("Erreur SQL détaillée:", error);
        toast.error(`Erreur: ${error.message}`);
        return;
      }

      // Mettre à jour approved = false via RPC sécurisée (H-6)
      const { error: profileError } = await supabase
        .rpc("approve_athlete", { p_athlete_id: selectedAthleteForPause.athlete_id, p_approved: false });

      if (profileError) {
        console.error("Erreur mise à jour profil:", profileError);
      }

      if (reminderDate) {
        toast.success(`Athlète mis en pause. Rappel programmé pour le ${reminderDate.toLocaleDateString("fr-FR")}`);
      } else {
        toast.success("Athlète mis en pause (sans rappel)");
      }

      setShowPauseDialog(false);
      setSelectedAthleteForPause(null);
      await loadRelationships();
    } catch (error: any) {
      console.error("Erreur lors de la mise en pause:", error);
      toast.error(`Erreur: ${error.message || "Impossible de mettre en pause"}`);
    }
  };

  const handleToggleExternalClient = async (clientId: string, currentStatus: boolean) => {
    try {
      const { error } = await supabase
        .from("external_clients")
        .update({ is_active: !currentStatus })
        .eq("id", clientId);

      if (error) throw error;

      toast.success(!currentStatus ? "Client activé" : "Client désactivé");
      await loadRelationships();
    } catch (error: any) {
      console.error("Erreur:", error);
      toast.error("Erreur lors de la modification du statut");
    }
  };

  const handleAddExternalClient = async () => {
    if (!newExternalFirstName.trim() || !newExternalLastName.trim()) {
      toast.error("Le prénom et le nom sont obligatoires");
      return;
    }

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        toast.error("Session expirée");
        return;
      }

      const { error } = await supabase
        .from("external_clients")
        .insert({
          coach_id: session.user.id,
          first_name: newExternalFirstName.trim(),
          last_name: newExternalLastName.trim(),
          email: newExternalEmail.trim() || null,
          address: newExternalAddress.trim() || null,
          phone: newExternalPhone.trim() || null,
          is_active: true
        });

      if (error) {
        console.error("Erreur détaillée:", error);
        throw error;
      }

      toast.success("Client externe ajouté");
      setNewExternalFirstName("");
      setNewExternalLastName("");
      setNewExternalEmail("");
      setNewExternalAddress("");
      setNewExternalPhone("");
      setShowAddExternalDialog(false);
      await loadRelationships();
    } catch (error: any) {
      console.error("Erreur:", error);
      toast.error(`Erreur: ${error.message || "Impossible d'ajouter le client"}`);
    }
  };

  const openContactDialog = (
    type: "athlete" | "external",
    id: string,
    name: string,
    currentAddress: string | null | undefined,
    currentPhone: string | null | undefined
  ) => {
    setContactTarget({ type, id, name });
    setContactAddress(currentAddress || "");
    setContactPhone(currentPhone || "");
    setShowContactDialog(true);
  };

  const handleSaveContact = async () => {
    if (!contactTarget) return;

    try {
      if (contactTarget.type === "athlete") {
        const { error } = await supabase
          .from("coach_athlete_relationships")
          .update({
            client_address: contactAddress.trim() || null,
            client_phone: contactPhone.trim() || null,
          } as any)
          .eq("id", contactTarget.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("external_clients")
          .update({
            address: contactAddress.trim() || null,
            phone: contactPhone.trim() || null,
          })
          .eq("id", contactTarget.id);
        if (error) throw error;
      }

      toast.success("Coordonnées mises à jour");
      setShowContactDialog(false);
      setContactTarget(null);
      await loadRelationships();
    } catch (error: any) {
      console.error("Erreur:", error);
      toast.error(`Erreur: ${error.message || "Impossible de sauvegarder"}`);
    }
  };

  // Supprime un athlète EN PAUSE : efface ses entraînements + retire la relation.
  // Garde son compte, sa compta et ses factures (le profil n'est pas supprimé).
  const handleDeleteAthlete = async (rel: AthleteRelationship) => {
    const athleteId = rel.athlete_id;
    try {
      // 1) Données d'entraînement : semaines → séances → exercices (+ retours)
      const { data: weeks } = await supabase.from("training_weeks").select("id").eq("athlete_id", athleteId);
      const weekIds = (weeks || []).map((w: any) => w.id);
      if (weekIds.length) {
        const { data: sessions } = await supabase.from("training_sessions").select("id").in("week_id", weekIds);
        const sessionIds = (sessions || []).map((s: any) => s.id);
        if (sessionIds.length) await supabase.from("session_exercises").delete().in("session_id", sessionIds);
        await supabase.from("training_sessions").delete().in("week_id", weekIds);
        await supabase.from("training_weeks").delete().eq("athlete_id", athleteId);
      }
      // 2) Suivi perso (best-effort : peut être restreint par RLS, on n'échoue pas dessus)
      await supabase.from("daily_fatigue_log").delete().eq("user_id", athleteId);
      await supabase.from("weight_tracking").delete().eq("user_id", athleteId);
      await supabase.from("custom_sessions").delete().eq("user_id", athleteId);
      // 3) Marquer la relation "supprimée" : l'athlète perd l'accès et tombera sur la
      //    page de réactivation. On garde la ligne (compte/compta/factures conservés).
      const { error: relErr } = await supabase
        .from("coach_athlete_relationships")
        .update({ status: "removed" } as any)
        .eq("id", rel.id);
      if (relErr) throw relErr;
      toast.success("Athlète supprimé — accès coupé, entraînements effacés, compta et factures conservées");
      await loadRelationships();
    } catch (error: any) {
      console.error("Erreur suppression athlète:", error);
      toast.error(`Suppression impossible : ${error?.message || error?.details || "cause inconnue"}`);
    }
  };

  const handleDeleteExternalClient = async (clientId: string) => {
    try {
      const { error } = await supabase
        .from("external_clients")
        .delete()
        .eq("id", clientId);

      if (error) throw error;

      toast.success("Client externe supprimé");
      await loadRelationships();
    } catch (error: any) {
      console.error("Erreur suppression client externe:", error);
      // Afficher la vraie cause (RLS, contrainte, trigger…) pour diagnostiquer
      const detail = error?.message || error?.details || error?.hint || error?.code || "cause inconnue";
      toast.error(`Suppression impossible : ${detail}`);
    }
  };

  // Filtrer les athlètes selon la recherche
  // Normalise pour une recherche insensible à la casse ET aux accents (jerome = jérôme)
  const norm = (s: string) => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

  const filterAthletes = (athletes: AthleteRelationship[]) => {
    if (!searchQuery.trim()) return athletes;
    const query = norm(searchQuery);
    return athletes.filter((rel) => {
      const full = norm(`${rel.athlete.first_name || ""} ${rel.athlete.last_name || ""}`);
      return full.includes(query);
    });
  };

  // Filtrer les clients externes selon la recherche
  const filterExternalClients = (clients: ExternalClient[]) => {
    if (!searchQuery.trim()) return clients;
    const query = norm(searchQuery);
    return clients.filter((client) => {
      const full = norm(`${client.first_name || ""} ${client.last_name || ""}`);
      return full.includes(query);
    });
  };

  // Retourne la clé de semaine courante ex: "2026-W19"
  const getCurrentWeekKey = () => {
    const now = new Date();
    const week = getWeekNumber(now);
    const year = getWeekYear(now);
    return `${year}-W${String(week).padStart(2, "0")}`;
  };

  // Épingler / désépingler un athlète en prioritaire pour la semaine en cours
  const togglePriority = async (relationship: AthleteRelationship) => {
    const weekKey = getCurrentWeekKey();
    const isAlreadyPriority = relationship.priority_week === weekKey;
    const newValue = isAlreadyPriority ? null : weekKey;

    // Mise à jour locale immédiate
    setApprovedAthletes((prev) =>
      prev.map((a) =>
        a.id === relationship.id ? { ...a, priority_week: newValue } : a
      )
    );

    // Persist en base
    const { error } = await supabase
      .from("coach_athlete_relationships")
      .update({ priority_week: newValue } as any)
      .eq("id", relationship.id);

    if (error) {
      console.error("Error saving priority:", error);
      toast.error("Erreur lors de la sauvegarde");
      // Rollback
      setApprovedAthletes((prev) =>
        prev.map((a) =>
          a.id === relationship.id ? { ...a, priority_week: relationship.priority_week } : a
        )
      );
    } else {
      toast.success(newValue ? "Athlète épinglé en priorité cette semaine" : "Priorité retirée");
    }
  };

  // Tri des athlètes approuvés :
  // 1. « À programmer » (weeksAheadCount undefined) → tout en haut
  // 2. Validés → en dessous, du plus urgent (juste validé) au plus en avance
  // Au sein du groupe « à programmer », l'ordre manuel (display_order, défini
  // par glisser-déposer) prime, départagé par nom.
  const currentWeekKey = getCurrentWeekKey();
  const groupOf = (r: AthleteRelationship) => (r.weeksAheadCount === undefined ? 0 : 1);
  // Un athlète validé à la main cette semaine compte comme « à jour ».
  const effectiveAthletes = approvedAthletes.map((a) =>
    a.weeksAheadCount === undefined && a.validated_week === currentWeekKey
      ? { ...a, weeksAheadCount: 0, manualDone: true }
      : a
  );
  const sortedApprovedAthletes = [...effectiveAthletes].sort((a, b) => {
    const ga = groupOf(a);
    const gb = groupOf(b);
    if (ga !== gb) return ga - gb;
    if (ga === 1 && a.weeksAheadCount !== b.weeksAheadCount) {
      return (a.weeksAheadCount ?? 0) - (b.weeksAheadCount ?? 0);
    }
    const ao = a.display_order ?? Number.MAX_SAFE_INTEGER;
    const bo = b.display_order ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    const an = `${a.athlete?.last_name || ""} ${a.athlete?.first_name || ""}`.trim().toLowerCase();
    const bn = `${b.athlete?.last_name || ""} ${b.athlete?.first_name || ""}`.trim().toLowerCase();
    return an.localeCompare(bn);
  });

  const filteredPending = filterAthletes(pendingRequests);
  const filteredApproved = filterAthletes(sortedApprovedAthletes);

  // Statut de programmation par athlète (pour repérer ce qu'il reste à faire)
  const progStatus = (r: AthleteRelationship) => {
    const w = r.weeksAheadCount;
    if (w === undefined) return { kind: "todo" as const, label: "À programmer", color: "#f0b429" };
    if (w === 0) return { kind: "ok" as const, label: "À jour", color: "#22c55e" };
    return { kind: "ahead" as const, label: `+${w} sem.`, color: "#06b6d4" };
  };
  const statusKind = (r: AthleteRelationship) =>
    r.weeksAheadCount === undefined ? "todo" : r.weeksAheadCount === 0 ? "ok" : "ahead";
  const kpiCounts = {
    todo: filteredApproved.filter((r) => statusKind(r) === "todo").length,
    ok: filteredApproved.filter((r) => statusKind(r) === "ok").length,
    ahead: filteredApproved.filter((r) => statusKind(r) === "ahead").length,
  };
  const todoCount = kpiCounts.todo;
  const visibleApproved =
    progFilter === "tous" ? filteredApproved : filteredApproved.filter((r) => statusKind(r) === progFilter);
  // Groupes pour l'affichage en deux sections (focus « à programmer » + suivi)
  const todoAthletes = visibleApproved.filter((r) => statusKind(r) === "todo");
  const suiviAthletes = visibleApproved.filter((r) => statusKind(r) !== "todo");
  const filteredPaused = filterAthletes(pausedAthletes);
  const filteredExternalClients = filterExternalClients(externalClients);

  // Glisser-déposer pour réordonner : actif seulement dans la vue « Tous »
  // sans recherche, là où la liste reflète directement l'ordre manuel.
  const canReorder = progFilter === "tous" && !searchQuery.trim();

  const reorderAthletes = async (fromId: string, toId: string) => {
    if (!fromId || !toId || fromId === toId) return;
    const ordered = [...sortedApprovedAthletes];
    const from = ordered.findIndex((a) => a.id === fromId);
    const to = ordered.findIndex((a) => a.id === toId);
    if (from < 0 || to < 0) return;
    // Réordonnancement seulement à l'intérieur d'un même groupe (à programmer / validés)
    if (groupOf(ordered[from]) !== groupOf(ordered[to])) return;

    const [moved] = ordered.splice(from, 1);
    ordered.splice(to, 0, moved);
    const withOrder = ordered.map((a, i) => ({ ...a, display_order: i }));

    // Mise à jour locale immédiate
    const orderById = new Map(withOrder.map((a) => [a.id, a.display_order]));
    setApprovedAthletes((prev) =>
      prev.map((a) => (orderById.has(a.id) ? { ...a, display_order: orderById.get(a.id)! } : a))
    );

    // Persiste toutes les lignes dont l'ordre enregistré change (y compris celles
    // qui n'avaient pas encore d'ordre, sinon elles passeraient en bas au rechargement)
    const affected = withOrder.filter((a, i) => ordered[i].display_order !== a.display_order);
    const results = await Promise.all(
      affected.map((a) =>
        supabase
          .from("coach_athlete_relationships")
          .update({ display_order: a.display_order } as any)
          .eq("id", a.id)
      )
    );
    if (results.some((r) => r.error)) {
      console.error("Error saving order:", results.find((r) => r.error)?.error);
      toast.error("Erreur lors de l'enregistrement de l'ordre");
      loadRelationships();
    }
  };

  // Valider la semaine sans programmer de séance (ou annuler cette validation).
  const toggleValidated = async (relationship: AthleteRelationship) => {
    const newValue = relationship.manualDone ? null : currentWeekKey;
    const { error } = await supabase
      .from("coach_athlete_relationships")
      .update({ validated_week: newValue } as any)
      .eq("id", relationship.id);
    if (error) {
      console.error("Error saving validation:", error);
      toast.error("Erreur lors de la validation");
      return;
    }
    setApprovedAthletes((prev) =>
      prev.map((a) => (a.id === relationship.id ? { ...a, validated_week: newValue } : a))
    );
    toast.success(newValue ? "Semaine validée sans séance" : "Validation annulée");
  };

  // « Plus tard » : envoie l'athlète tout en bas des athlètes à programmer.
  const postponeAthlete = async (id: string) => {
    const todo = sortedApprovedAthletes.filter((a) => groupOf(a) === 0);
    const last = todo[todo.length - 1];
    if (!last || last.id === id) return;
    await reorderAthletes(id, last.id);
  };

  // Rendu d'une vignette athlète. `focus` = section « à programmer » (accent or,
  // avatar coloré, bouton « Programmer » au survol, glisser-déposer activé).
  const renderAthleteCard = (relationship: AthleteRelationship, focus: boolean) => {
    const ps = progStatus(relationship);
    const a = relationship.athlete;
    const rowDraggable = canReorder && focus;
    const isDragging = dragId === relationship.id;
    const isOver = rowDraggable && overId === relationship.id && dragId !== relationship.id;
    const initials =
      `${(a.first_name || "").trim()[0] || ""}${(a.last_name || "").trim()[0] || ""}`.toUpperCase() || "?";
    const hasContact =
      relationship.client_address || relationship.client_phone || a?.address || a?.phone;
    const isPriority = relationship.priority_week === currentWeekKey;
    return (
      <div
        key={relationship.id}
        draggable={rowDraggable}
        onDragStart={rowDraggable ? (e) => { setDragId(relationship.id); e.dataTransfer.effectAllowed = "move"; } : undefined}
        onDragOver={rowDraggable ? (e) => { e.preventDefault(); if (overId !== relationship.id) setOverId(relationship.id); } : undefined}
        onDragLeave={rowDraggable ? () => setOverId((cur) => (cur === relationship.id ? null : cur)) : undefined}
        onDrop={rowDraggable ? (e) => { e.preventDefault(); if (dragId) reorderAthletes(dragId, relationship.id); setDragId(null); setOverId(null); } : undefined}
        onDragEnd={rowDraggable ? () => { setDragId(null); setOverId(null); } : undefined}
        className={`group relative flex items-center gap-2.5 sm:gap-3 rounded-lg border bg-card px-2.5 py-2 sm:px-3 sm:py-2 cursor-pointer transition-colors hover:border-muted-foreground/40 ${focus ? "pl-3 sm:pl-3.5" : ""} ${isDragging ? "opacity-40" : ""} ${isOver ? "ring-2 ring-primary border-primary" : ""}`}
        style={focus ? { borderColor: `${ps.color}59` } : undefined}
        onClick={() => navigate(`/coach/client/${relationship.athlete_id}`)}
      >
        {focus && (
          <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full" style={{ backgroundColor: ps.color }} />
        )}
        {rowDraggable && (
          <div
            className="hidden sm:flex items-center justify-center text-muted-foreground/40 group-hover:text-muted-foreground flex-shrink-0 -ml-1 cursor-grab active:cursor-grabbing"
            title="Glisser pour prioriser"
            onClick={(e) => e.stopPropagation()}
          >
            <GripVertical className="h-4 w-4" />
          </div>
        )}
        <div
          className="h-8 w-8 sm:h-9 sm:w-9 rounded-full flex items-center justify-center flex-shrink-0 font-semibold text-xs sm:text-sm"
          style={{ backgroundColor: `${ps.color}22`, color: ps.color }}
        >
          {initials}
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm leading-tight truncate">
            {a.first_name} {a.last_name}
          </p>
          <p className="text-[11px] sm:text-xs text-muted-foreground truncate leading-tight">{a.email}</p>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          {!focus && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold whitespace-nowrap"
              style={{ backgroundColor: `${ps.color}1f`, color: ps.color }}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: ps.color }} />
              {relationship.manualDone ? "Validé" : ps.label}
            </span>
          )}
          <div className="flex items-center gap-1 sm:gap-1.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
            {focus && (
              <Button
                size="sm"
                onClick={(e) => { e.stopPropagation(); navigate(`/coach/client/${relationship.athlete_id}`); }}
                className="hidden sm:inline-flex h-8 px-3 text-xs font-semibold"
                style={{ backgroundColor: "#f0b429", color: "#1a1205" }}
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Programmer
              </Button>
            )}
            {(focus || relationship.manualDone) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={(e) => { e.stopPropagation(); toggleValidated(relationship); }}
                className={`h-7 w-7 p-0 ${relationship.manualDone ? "text-green-500 hover:text-muted-foreground" : "text-muted-foreground hover:text-green-500"}`}
                title={relationship.manualDone ? "Annuler la validation" : "Valider la semaine sans séance"}
              >
                <Check className="h-3.5 w-3.5" />
              </Button>
            )}
            {focus && (
              <Button
                size="sm"
                variant="ghost"
                onClick={(e) => { e.stopPropagation(); postponeAthlete(relationship.id); }}
                className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                title="Plus tard : descendre en bas de la liste à programmer"
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={(e) => { e.stopPropagation(); togglePriority(relationship); }}
              className={`h-7 w-7 p-0 ${isPriority ? "text-amber-400 hover:text-amber-500" : "text-muted-foreground hover:text-amber-400"}`}
              title={isPriority ? "Retirer la priorité cette semaine" : "Épingler en priorité cette semaine"}
            >
              <Pin className={`h-3.5 w-3.5 ${isPriority ? "fill-amber-400" : ""}`} />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                openContactDialog(
                  "athlete",
                  relationship.id,
                  `${a.first_name || ""} ${a.last_name || ""}`.trim(),
                  relationship.client_address,
                  relationship.client_phone
                );
              }}
              className={`h-7 w-7 p-0 ${hasContact ? "text-primary" : "text-muted-foreground"}`}
              title="Adresse / Téléphone"
            >
              <MapPin className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={(e) => { e.stopPropagation(); handlePauseClick(relationship); }}
              className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
              title="Mettre en pause"
            >
              <Pause className="h-3.5 w-3.5" />
            </Button>
          </div>
          {!focus && <ChevronRight className="h-4 w-4 sm:h-5 sm:w-5 text-muted-foreground flex-shrink-0" />}
        </div>
      </div>
    );
  };

  console.log("MesClients state:", {
    pendingRequests: pendingRequests.length,
    approvedAthletes: approvedAthletes.length,
    pausedAthletes: pausedAthletes.length,
    filteredPaused: filteredPaused.length,
    searchQuery,
  });

  if (loading) {
    return <div className="text-center">Chargement...</div>;
  }

  return (
    <div className="space-y-2.5 sm:space-y-6 p-3 sm:p-0">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl sm:text-3xl font-bold">Mes athlètes</h1>
        <AvailabilityRequestButton />
      </div>

      <CoachRequestsInbox />

      <Tabs defaultValue="approved" className="w-full">
        <TabsList className="grid w-full grid-cols-4 h-auto gap-0.5 p-0.5">
          <TabsTrigger value="approved" className="text-[11px] sm:text-sm py-1.5 sm:py-2.5 px-1">
            <span className="hidden sm:inline">Mes athlètes</span>
            <span className="sm:hidden">Athlètes</span>
            {approvedAthletes.length > 0 && (
              <>
                <Badge className="ml-1 sm:ml-2 bg-green-600 text-xs">
                  {approvedAthletes.length}
                </Badge>
                {(() => {
                  const validatedCount = effectiveAthletes.filter(a => a.weeksAheadCount !== undefined).length;
                  const totalCount = approvedAthletes.length;
                  // N'afficher que si tous ne sont pas validés
                  if (validatedCount < totalCount) {
                    return (
                      <Badge variant="outline" className="ml-1 text-xs border-yellow-500 text-yellow-500 hidden sm:inline-flex">
                        {validatedCount}/{totalCount}
                      </Badge>
                    );
                  }
                  return null;
                })()}
              </>
            )}
          </TabsTrigger>
          <TabsTrigger value="pending" className="text-[11px] sm:text-sm py-1.5 sm:py-2.5 px-1">
            <span className="hidden sm:inline">Demandes en attente</span>
            <span className="sm:hidden">Demandes</span>
            {pendingRequests.length > 0 && (
              <Badge variant="secondary" className="ml-1 text-[10px] sm:text-xs px-1">
                {pendingRequests.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="paused" className="text-[11px] sm:text-sm py-1.5 sm:py-2.5 px-1">
            <span className="hidden sm:inline">En pause</span>
            <span className="sm:hidden">Pause</span>
          </TabsTrigger>
          <TabsTrigger value="external" className="text-[11px] sm:text-sm py-1.5 sm:py-2.5 px-1">
            <span className="hidden sm:inline">Clients externes</span>
            <span className="sm:hidden">Externes</span>
            {externalClients.length > 0 && (
              <Badge className="ml-1 bg-blue-600 text-[10px] sm:text-xs px-1">
                {externalClients.length}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        <div className="relative mt-3 sm:mt-4 sticky top-0 z-20 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/70 py-2 -mx-1 px-1 rounded-lg">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            type="text"
            placeholder="Rechercher par prénom ou nom..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10 h-11"
          />
          {searchQuery.trim() && (() => {
            const seen = new Set<string>();
            const results = [...filteredApproved, ...filteredPaused]
              .filter((r) => { if (seen.has(r.athlete_id)) return false; seen.add(r.athlete_id); return true; });
            return (
              <div className="mt-2 rounded-xl border border-border bg-card shadow-lg overflow-hidden max-h-[45vh] overflow-y-auto">
                {results.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-4">Aucun athlète ne correspond</p>
                ) : results.map((r) => {
                  const paused = pausedAthletes.some((p) => p.athlete_id === r.athlete_id);
                  return (
                    <button
                      key={r.athlete_id}
                      type="button"
                      onClick={() => navigate(`/coach/client/${r.athlete_id}`)}
                      className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/50 active:bg-muted transition-colors border-b border-border/50 last:border-0"
                    >
                      <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                        <User className="h-4 w-4 text-primary" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm truncate">{r.athlete.first_name} {r.athlete.last_name}</p>
                        <p className="text-xs text-muted-foreground truncate">{r.athlete.email}</p>
                      </div>
                      {paused && <span className="text-[10px] text-muted-foreground shrink-0 px-1.5 py-0.5 rounded bg-muted">Pause</span>}
                      <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </div>

        <TabsContent value="pending" className="space-y-3 sm:space-y-4">
          <Card>
            <CardHeader className="p-3 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Demandes en attente de validation</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Ces athlètes aimeraient que tu sois leur coach, {firstName}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
              {filteredPending.length === 0 ? (
                <p className="text-center text-muted-foreground py-6 sm:py-8 text-sm">
                  {searchQuery ? "Aucune demande ne correspond à ta recherche" : "Aucune demande en attente"}
                </p>
              ) : (
                <div className="space-y-2 sm:space-y-4">
                  {filteredPending.map((request) => (
                    <div
                      key={request.id}
                      className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-2.5 sm:p-4 border rounded-lg gap-2 sm:gap-4"
                    >
                      <div className="flex items-center gap-2.5 sm:gap-4 w-full sm:w-auto">
                        <div className="h-9 w-9 sm:h-12 sm:w-12 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                          <User className="h-4 w-4 sm:h-6 sm:w-6 text-primary" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-sm sm:text-base truncate">
                            {request.athlete.first_name} {request.athlete.last_name}
                          </p>
                          <p className="text-xs sm:text-sm text-muted-foreground truncate">
                            {request.athlete.email}
                          </p>
                          <p className="text-[10px] sm:text-xs text-muted-foreground mt-0.5 sm:mt-1">
                            <Clock className="h-2.5 w-2.5 sm:h-3 sm:w-3 inline mr-0.5 sm:mr-1" />
                            Demandé le {new Date(request.requested_at).toLocaleDateString()}
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-1.5 sm:gap-2 w-full sm:w-auto">
                        <Button
                          size="sm"
                          onClick={() => handleResponse(request.id, "approved")}
                          className="flex-1 sm:flex-none h-8 text-xs"
                        >
                          <Check className="h-3.5 w-3.5 sm:mr-1" />
                          <span className="hidden sm:inline">Accepter</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => handleResponse(request.id, "rejected")}
                          className="h-8 text-xs"
                        >
                          <X className="h-3.5 w-3.5 sm:mr-1" />
                          <span className="hidden sm:inline">Refuser</span>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="approved" className="space-y-3 sm:space-y-4">
          <Card>
            <CardHeader className="p-3 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Tes athlètes</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Liste des athlètes que tu accompagnes
              </CardDescription>
            </CardHeader>
            <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
              {/* Indicateurs cliquables (filtrent la liste) */}
              <div className="grid grid-cols-3 gap-2 mb-3 sm:mb-4">
                {([
                  { key: "todo", label: "À programmer", count: kpiCounts.todo, color: "#f0b429" },
                  { key: "ok", label: "À jour", count: kpiCounts.ok, color: "#22c55e" },
                  { key: "ahead", label: "En avance", count: kpiCounts.ahead, color: "#06b6d4" },
                ] as const).map((k) => {
                  const sel = progFilter === k.key;
                  return (
                    <button
                      key={k.key}
                      type="button"
                      onClick={() => setProgFilter(sel ? "tous" : k.key)}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 sm:py-2.5 transition-all ${sel ? "border-transparent" : "border-border hover:border-muted-foreground/40"}`}
                      style={sel ? { boxShadow: `inset 0 0 0 1px ${k.color}`, backgroundColor: `${k.color}14` } : undefined}
                    >
                      <span className="flex items-center gap-1.5 text-[11px] sm:text-xs text-muted-foreground min-w-0">
                        <span className="h-2 w-2 rounded-full flex-shrink-0" style={{ backgroundColor: k.color }} />
                        <span className="truncate">{k.label}</span>
                      </span>
                      <span className="text-lg sm:text-xl font-bold leading-none" style={{ color: sel ? k.color : undefined }}>
                        {k.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {progFilter !== "tous" && (
                <button
                  type="button"
                  onClick={() => setProgFilter("tous")}
                  className="text-xs text-muted-foreground hover:text-foreground mb-3 inline-flex items-center gap-1"
                >
                  ← Tout afficher
                </button>
              )}

              {visibleApproved.length === 0 ? (
                <p className="text-center text-muted-foreground py-6 sm:py-8 text-sm">
                  {searchQuery ? "Aucun athlète ne correspond à ta recherche" : progFilter === "todo" ? "Tout est programmé 🎉" : "Aucun athlète dans cette catégorie"}
                </p>
              ) : (
                <div className="space-y-4 sm:space-y-5">
                  {todoAthletes.length > 0 && (
                    <section>
                      <div className="flex items-center gap-2.5 mb-3">
                        <h3 className="text-sm font-semibold">À programmer</h3>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full" style={{ backgroundColor: "#f0b42926", color: "#f0b429" }}>
                          {todoAthletes.length}
                        </span>
                        {canReorder && (
                          <span className="ml-auto hidden sm:flex items-center gap-1.5 text-[11px] text-muted-foreground/70">
                            <GripVertical className="h-3.5 w-3.5" /> glisse pour prioriser
                          </span>
                        )}
                      </div>
                      <div className="space-y-2 sm:space-y-0 sm:grid sm:grid-cols-2 xl:grid-cols-3 sm:gap-2.5">
                        {todoAthletes.map((relationship) => renderAthleteCard(relationship, true))}
                      </div>
                    </section>
                  )}

                  {suiviAthletes.length > 0 && (
                    <section>
                      <div className="flex items-center gap-2.5 mb-3">
                        <h3 className="text-sm font-semibold">Suivi</h3>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                          {suiviAthletes.length}
                        </span>
                      </div>
                      <div className="space-y-2 sm:space-y-0 sm:grid sm:grid-cols-2 xl:grid-cols-3 sm:gap-2.5">
                        {suiviAthletes.map((relationship) => renderAthleteCard(relationship, false))}
                      </div>
                    </section>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="paused" className="space-y-3 sm:space-y-4">
          <Card>
            <CardHeader className="p-3 sm:p-6">
              <CardTitle className="text-base sm:text-lg">Athlètes en pause</CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Liste des athlètes dont le suivi est actuellement en pause
              </CardDescription>
            </CardHeader>
            <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
              {pausedAthletes.length === 0 ? (
                <p className="text-center text-muted-foreground py-6 sm:py-8 text-sm">
                  {searchQuery ? "Aucun athlète en pause ne correspond à ta recherche" : "Aucun athlète en pause"}
                </p>
              ) : (
                <div className="space-y-2 sm:space-y-4">
                  {filteredPaused.map((relationship) => (
                    <div
                      key={relationship.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between p-2.5 sm:p-4 border rounded-lg hover:border-primary transition-colors gap-2 sm:gap-4 cursor-pointer"
                      onClick={() => navigate(`/coach/client/${relationship.athlete_id}`)}
                    >
                      <div className="flex items-center gap-2.5 sm:gap-4 flex-1">
                        <div className="h-9 w-9 sm:h-12 sm:w-12 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                          <User className="h-4 w-4 sm:h-6 sm:w-6 text-muted-foreground" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-sm sm:text-base truncate">
                            {relationship.athlete.first_name} {relationship.athlete.last_name}
                          </p>
                          <p className="text-xs sm:text-sm text-muted-foreground truncate">
                            {relationship.athlete.email}
                          </p>
                          {relationship.athlete.date_of_birth && (
                            <p className="text-[10px] sm:text-xs text-muted-foreground mt-0.5 sm:mt-1">
                              Né(e) le {new Date(relationship.athlete.date_of_birth).toLocaleDateString()}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 sm:gap-2 justify-end">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            openContactDialog(
                              "athlete",
                              relationship.id,
                              `${relationship.athlete.first_name || ""} ${relationship.athlete.last_name || ""}`.trim(),
                              relationship.client_address,
                              relationship.client_phone
                            );
                          }}
                          className={`h-6 w-6 p-0 ${relationship.client_address || relationship.client_phone || relationship.athlete?.address || relationship.athlete?.phone ? "text-primary" : "text-muted-foreground"}`}
                          title="Adresse / Téléphone"
                        >
                          <MapPin className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePauseClick(relationship);
                          }}
                          className="h-7 sm:h-8 text-xs px-2 sm:px-3"
                        >
                          <Play className="h-3 w-3 sm:h-4 sm:w-4 sm:mr-1" />
                          <span className="hidden sm:inline">Réactiver</span>
                        </Button>
                        <Badge variant="outline" className="text-[10px] sm:text-xs h-5 sm:h-auto px-1.5 sm:px-2">
                          <Pause className="h-2.5 w-2.5 sm:h-3 sm:w-3 mr-0.5 sm:mr-1" />
                          <span className="hidden sm:inline">En pause</span>
                          <span className="sm:hidden">Pause</span>
                        </Badge>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button size="sm" variant="destructive" onClick={(e) => e.stopPropagation()} className="h-7 sm:h-8 w-7 sm:w-8 p-0" title="Supprimer l'athlète">
                              <Trash2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent className="mx-4 sm:mx-auto max-w-[95vw] sm:max-w-md" onClick={(e) => e.stopPropagation()}>
                            <AlertDialogHeader>
                              <AlertDialogTitle className="text-base sm:text-lg">Supprimer cet athlète ?</AlertDialogTitle>
                              <AlertDialogDescription className="text-xs sm:text-sm">
                                Toutes les données d'entraînement de{" "}
                                <strong>{`${relationship.athlete.first_name || ""} ${relationship.athlete.last_name || ""}`.trim() || relationship.athlete.email}</strong>{" "}
                                seront <strong>définitivement effacées</strong> (séances, exercices, retours) et l'athlète sera retiré de ta liste.
                                <br /><br />
                                Il <strong>n'aura plus accès à l'application</strong> : à sa prochaine connexion, il verra une page lui proposant de <strong>demander une réactivation</strong> (tu recevras la demande par mail). Sa <strong>comptabilité et ses factures sont conservées</strong>.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel onClick={(e) => e.stopPropagation()}>Annuler</AlertDialogCancel>
                              <AlertDialogAction onClick={(e) => { e.stopPropagation(); handleDeleteAthlete(relationship); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                                Supprimer
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                        <ChevronRight className="h-4 w-4 sm:h-5 sm:w-5 text-muted-foreground flex-shrink-0" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="external" className="space-y-3 sm:space-y-4">
          <Card>
            <CardHeader className="p-3 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4">
                <div>
                  <CardTitle className="text-base sm:text-lg">Clients externes</CardTitle>
                  <CardDescription className="text-xs sm:text-sm">
                    Clients présentiels n'utilisant pas l'application
                  </CardDescription>
                </div>
                <Dialog open={showAddExternalDialog} onOpenChange={setShowAddExternalDialog}>
                  <DialogTrigger asChild>
                    <Button className="h-8 text-xs sm:h-9 sm:text-sm w-full sm:w-auto">
                      <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4 mr-1 sm:mr-2" />
                      Ajouter un client
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="mx-4 sm:mx-auto max-w-[95vw] sm:max-w-md">
                    <DialogHeader>
                      <DialogTitle className="text-base sm:text-lg">Ajouter un client externe</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 sm:space-y-4">
                      <div>
                        <Label htmlFor="firstName" className="text-xs sm:text-sm">Prénom *</Label>
                        <Input
                          id="firstName"
                          value={newExternalFirstName}
                          onChange={(e) => setNewExternalFirstName(e.target.value)}
                          placeholder="Prénom"
                          className="h-9 text-sm"
                        />
                      </div>
                      <div>
                        <Label htmlFor="lastName" className="text-xs sm:text-sm">Nom *</Label>
                        <Input
                          id="lastName"
                          value={newExternalLastName}
                          onChange={(e) => setNewExternalLastName(e.target.value)}
                          placeholder="Nom"
                          className="h-9 text-sm"
                        />
                      </div>
                      <div>
                        <Label htmlFor="email" className="text-xs sm:text-sm">Email (optionnel)</Label>
                        <Input
                          id="email"
                          type="email"
                          value={newExternalEmail}
                          onChange={(e) => setNewExternalEmail(e.target.value)}
                          placeholder="email@exemple.com"
                          className="h-9 text-sm"
                        />
                      </div>
                      <div>
                        <Label htmlFor="address" className="text-xs sm:text-sm">Adresse (optionnel)</Label>
                        <Input
                          id="address"
                          value={newExternalAddress}
                          onChange={(e) => setNewExternalAddress(e.target.value)}
                          placeholder="123 rue Example, 75001 Paris"
                          className="h-9 text-sm"
                        />
                      </div>
                      <div>
                        <Label htmlFor="phone" className="text-xs sm:text-sm">Téléphone (optionnel)</Label>
                        <Input
                          id="phone"
                          value={newExternalPhone}
                          onChange={(e) => setNewExternalPhone(e.target.value)}
                          placeholder="06 12 34 56 78"
                          className="h-9 text-sm"
                        />
                      </div>
                      <Button onClick={handleAddExternalClient} className="w-full h-9 text-sm">
                        Ajouter
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
            </CardHeader>
            <CardContent className="p-3 sm:p-6 pt-0 sm:pt-0">
              {filteredExternalClients.length === 0 ? (
                <p className="text-center text-muted-foreground py-6 sm:py-8 text-sm">
                  {searchQuery ? "Aucun client externe ne correspond à ta recherche" : "Aucun client externe"}
                </p>
              ) : (
                <div className="space-y-2 sm:space-y-4">
                  {filteredExternalClients.map((client) => (
                    <div
                      key={client.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between p-2.5 sm:p-4 border rounded-lg hover:border-primary transition-colors gap-2 sm:gap-4"
                    >
                      <div className="flex items-center gap-2.5 sm:gap-4 flex-1">
                        <div className={`h-9 w-9 sm:h-12 sm:w-12 rounded-full ${client.is_active ? 'bg-blue-600/10' : 'bg-muted'} flex items-center justify-center flex-shrink-0`}>
                          <User className={`h-4 w-4 sm:h-6 sm:w-6 ${client.is_active ? 'text-blue-600' : 'text-muted-foreground'}`} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-sm sm:text-base truncate">
                            {client.first_name} {client.last_name}
                          </p>
                          {client.email && (
                            <p className="text-xs sm:text-sm text-muted-foreground truncate">
                              {client.email}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 sm:gap-2 justify-end">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openContactDialog(
                            "external",
                            client.id,
                            `${client.first_name} ${client.last_name}`,
                            client.address,
                            client.phone
                          )}
                          className={`h-6 w-6 p-0 ${client.address || client.phone ? "text-primary" : "text-muted-foreground"}`}
                          title="Adresse / Téléphone"
                        >
                          <MapPin className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant={client.is_active ? "outline" : "default"}
                          onClick={() => handleToggleExternalClient(client.id, client.is_active)}
                          className="h-7 sm:h-8 text-xs px-2 sm:px-3"
                        >
                          {client.is_active ? (
                            <>
                              <Pause className="h-3 w-3 sm:h-4 sm:w-4 sm:mr-1" />
                              <span className="hidden sm:inline">Désactiver</span>
                            </>
                          ) : (
                            <>
                              <Play className="h-3 w-3 sm:h-4 sm:w-4 sm:mr-1" />
                              <span className="hidden sm:inline">Activer</span>
                            </>
                          )}
                        </Button>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              size="sm"
                              variant="destructive"
                              className="h-7 w-7 sm:h-8 sm:w-8 p-0"
                            >
                              <Trash2 className="h-3 w-3 sm:h-4 sm:w-4" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent className="mx-4 sm:mx-auto max-w-[95vw] sm:max-w-md">
                            <AlertDialogHeader>
                              <AlertDialogTitle className="text-base sm:text-lg">Supprimer ce client ?</AlertDialogTitle>
                              <AlertDialogDescription className="text-xs sm:text-sm">
                                Cette action est irréversible. Le client "{client.first_name} {client.last_name}" sera définitivement supprimé.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter className="flex-row gap-2 sm:gap-0">
                              <AlertDialogCancel className="flex-1 sm:flex-none h-9 text-sm">Annuler</AlertDialogCancel>
                              <AlertDialogAction
                                onClick={() => handleDeleteExternalClient(client.id)}
                                className="flex-1 sm:flex-none h-9 text-sm bg-destructive text-destructive-foreground hover:bg-destructive/90"
                              >
                                Supprimer
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                        <Badge variant={client.is_active ? "default" : "outline"} className={`text-[10px] sm:text-xs h-5 sm:h-auto px-1.5 sm:px-2 ${client.is_active ? "bg-blue-600" : ""}`}>
                          {client.is_active ? "Actif" : "Inactif"}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={showContactDialog} onOpenChange={setShowContactDialog}>
        <DialogContent className="mx-4 sm:mx-auto max-w-[95vw] sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base sm:text-lg">
              Coordonnées — {contactTarget?.name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 sm:space-y-4">
            <div>
              <Label htmlFor="contactAddress" className="text-xs sm:text-sm">Adresse (pour les factures)</Label>
              <Input
                id="contactAddress"
                value={contactAddress}
                onChange={(e) => setContactAddress(e.target.value)}
                placeholder="123 rue Example, 75001 Paris"
                className="h-9 text-sm"
              />
            </div>
            <div>
              <Label htmlFor="contactPhone" className="text-xs sm:text-sm">Téléphone</Label>
              <Input
                id="contactPhone"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="06 12 34 56 78"
                className="h-9 text-sm"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <Button variant="outline" onClick={() => setShowContactDialog(false)} className="flex-1 h-9 text-sm">
                Annuler
              </Button>
              <Button onClick={handleSaveContact} className="flex-1 h-9 text-sm">
                Enregistrer
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <PauseReminderDialog
        open={showPauseDialog}
        onOpenChange={setShowPauseDialog}
        athleteName={selectedAthleteForPause ? `${selectedAthleteForPause.athlete.first_name || ""} ${selectedAthleteForPause.athlete.last_name || ""}`.trim() : ""}
        onConfirm={handlePauseConfirm}
      />
    </div>
  );
}
