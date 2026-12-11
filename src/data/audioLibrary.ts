export type AudioCategory = "meditation" | "prepa-mentale";
export type AudioDuration = 5 | 12 | 25;

export interface AudioTrack {
  id: string;
  title: string;
  description: string;
  category: AudioCategory;
  duration: AudioDuration;
  emoji: string;
  /** Couleur de l'icône (classe Tailwind bg-*) */
  color: string;
  /** Axe lié (pour les 3 prépa mentale) */
  axis?: "confiance" | "stress" | "regularite";
  file: string; // chemin relatif depuis /public
}

export const AUDIO_LIBRARY: AudioTrack[] = [
  // ── MÉDITATIONS 5 min ────────────────────────────────────────────────────
  {
    id: "5min-coherence-cardiaque",
    title: "Cohérence cardiaque",
    description: "Ralentis ton rythme cardiaque et recentre-toi en 5 minutes.",
    category: "meditation",
    duration: 5,
    emoji: "🌬️",
    color: "bg-sky-400",
    file: "/audios/meditations/5min-coherence-cardiaque.mp3",
  },
  {
    id: "5min-motivation-entrainement",
    title: "Motivation entraînement",
    description: "Allume le feu avant ta séance.",
    category: "meditation",
    duration: 5,
    emoji: "⚡",
    color: "bg-yellow-400",
    file: "/audios/meditations/5min-motivation-entrainement.mp3",
  },
  {
    id: "5min-se-calmer-quand-on-est-enerve",
    title: "Se calmer",
    description: "Un ancrage rapide pour redescendre quand ça bout.",
    category: "meditation",
    duration: 5,
    emoji: "🌊",
    color: "bg-blue-400",
    file: "/audios/meditations/5min-se-calmer-quand-on-est-enerve.mp3",
  },
  {
    id: "5min-scan-du-corps-recuperation",
    title: "Scan du corps",
    description: "Prends conscience de ce que ressent ton corps après l'effort.",
    category: "meditation",
    duration: 5,
    emoji: "🧘",
    color: "bg-violet-400",
    file: "/audios/meditations/5min-scan-du-corps-recuperation.mp3",
  },
  // ── MÉDITATIONS 12 min ───────────────────────────────────────────────────
  {
    id: "12min-visualiser-son-objectif",
    title: "Visualiser son objectif",
    description: "Projette-toi dans la réussite de ton objectif.",
    category: "meditation",
    duration: 12,
    emoji: "🎯",
    color: "bg-orange-400",
    file: "/audios/meditations/12min-visualiser-son-objectif.mp3",
  },
  {
    id: "12min-reconnexion-a-soi",
    title: "Reconnexion à soi",
    description: "Retrouve ton équilibre intérieur.",
    category: "meditation",
    duration: 12,
    emoji: "✨",
    color: "bg-pink-400",
    file: "/audios/meditations/12min-reconnexion-a-soi.mp3",
  },
  {
    id: "12min-ecouter-sa-faim-et-ses-envies",
    title: "Écouter sa faim",
    description: "Développe ton écoute intérieure autour de l'alimentation.",
    category: "meditation",
    duration: 12,
    emoji: "🌱",
    color: "bg-green-400",
    file: "/audios/meditations/12min-ecouter-sa-faim-et-ses-envies.mp3",
  },
  // ── MÉDITATIONS 25 min ───────────────────────────────────────────────────
  {
    id: "25min-recuperation-profonde",
    title: "Récupération profonde",
    description: "Laisse ton corps et ton esprit récupérer pleinement.",
    category: "meditation",
    duration: 25,
    emoji: "🌙",
    color: "bg-indigo-400",
    file: "/audios/meditations/25min-recuperation-profonde.mp3",
  },
  {
    id: "25min-visualiser-sa-journee-de-competition",
    title: "Journée de compétition",
    description: "Prépare mentalement chaque instant de ta compétition.",
    category: "meditation",
    duration: 25,
    emoji: "🏆",
    color: "bg-yellow-400",
    file: "/audios/meditations/25min-visualiser-sa-journee-de-competition.mp3",
  },
  {
    id: "25min-rebondir-apres-un-echec-ou-une-blessure",
    title: "Rebondir",
    description: "Transforme l'adversité en élan pour la suite.",
    category: "meditation",
    duration: 25,
    emoji: "🔥",
    color: "bg-red-400",
    file: "/audios/meditations/25min-rebondir-apres-un-echec-ou-une-blessure.mp3",
  },
  {
    id: "25min-endormissement",
    title: "Endormissement",
    description: "Glisse doucement vers le sommeil.",
    category: "meditation",
    duration: 25,
    emoji: "💤",
    color: "bg-slate-400",
    file: "/audios/meditations/25min-endormissement.mp3",
  },
  // ── PRÉPA MENTALE ────────────────────────────────────────────────────────
  {
    id: "pm-confiance",
    title: "Confiance",
    description: "Renforce ta confiance en toi avant l'entraînement.",
    category: "prepa-mentale",
    duration: 5,
    emoji: "💪",
    color: "bg-yellow-400",
    axis: "confiance",
    file: "/audios/prepa-mentale/01-confiance-visualisation-de-reussite.mp3",
  },
  {
    id: "pm-stress",
    title: "Gestion du stress",
    description: "Une routine de respiration pour maîtriser ton stress.",
    category: "prepa-mentale",
    duration: 5,
    emoji: "🧠",
    color: "bg-blue-400",
    axis: "stress",
    file: "/audios/prepa-mentale/02-stress-respiration-et-routine.mp3",
  },
  {
    id: "pm-regularite",
    title: "Régularité",
    description: "Un rituel de fin de journée pour ancrer ta régularité.",
    category: "prepa-mentale",
    duration: 5,
    emoji: "⭐",
    color: "bg-green-400",
    axis: "regularite",
    file: "/audios/prepa-mentale/03-regularite-bilan-du-soir.mp3",
  },
];

export const DURATION_LABELS: Record<AudioDuration, string> = {
  5: "5 min",
  12: "12 min",
  25: "25 min",
};

export const CATEGORY_LABELS: Record<AudioCategory, string> = {
  meditation: "Méditation",
  "prepa-mentale": "Prépa mentale",
};
