import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  ChevronLeft, Play, Pause, Wind, Brain,
  SkipBack, Headphones,
} from "lucide-react";
import { useWakeLock } from "@/hooks/useWakeLock";
import { enableMixableAudioSession } from "@/lib/audioSession";
import { CoherenceCardiaque } from "@/components/CoherenceCardiaque";
import {
  AUDIO_LIBRARY,
  type AudioTrack,
  type AudioCategory,
  type AudioDuration,
  CATEGORY_LABELS,
  DURATION_LABELS,
} from "@/data/audioLibrary";

type View = "library" | "player" | "coherence";

const POSITION_KEY = (id: string) => `audio-pos-${id}`;

// ── Bibliothèque ─────────────────────────────────────────────────────────────

function CategoryBadge({ category }: { category: AudioCategory }) {
  return (
    <span
      className={`text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full ${
        category === "meditation"
          ? "bg-yellow-400/20 text-yellow-400"
          : "bg-blue-400/20 text-blue-400"
      }`}
    >
      {CATEGORY_LABELS[category]}
    </span>
  );
}

function AudioCard({ track, onPlay, index }: { track: AudioTrack; onPlay: () => void; index: number }) {
  const savedPos = Number(localStorage.getItem(POSITION_KEY(track.id)) ?? 0);
  const hasProgress = savedPos > 5;

  return (
    <button
      onClick={onPlay}
      style={{ animationDelay: `${index * 40}ms` }}
      className="animate-in fade-in slide-in-from-bottom-2 duration-300 w-full text-left bg-zinc-900 border border-zinc-800 rounded-2xl p-4 flex flex-col gap-3 hover:border-zinc-600 hover:bg-zinc-800 hover:scale-[1.02] active:scale-[0.97] transition-all"
    >
      {/* Icône + durée */}
      <div className="flex items-start justify-between">
        <div className={`w-10 h-10 rounded-xl ${track.color}/20 flex items-center justify-center text-xl`}>
          {track.emoji}
        </div>
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full mt-1 ${track.color}/20 text-white/60`}>
          {DURATION_LABELS[track.duration]}
        </span>
      </div>

      {/* Titre + description */}
      <div>
        <p className="font-bold text-sm leading-tight text-white">{track.title}</p>
        <p className="text-[11px] text-zinc-500 mt-1 leading-snug">{track.description}</p>
      </div>

      {/* Barre de progression + bouton */}
      <div className="space-y-2">
        {hasProgress && (
          <div className="h-0.5 bg-zinc-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-yellow-400/60 rounded-full"
              style={{ width: `${Math.min(100, (savedPos / (track.duration * 60)) * 100)}%` }}
            />
          </div>
        )}
        <div className="flex items-center justify-between">
          <span className={`text-[10px] font-medium ${hasProgress ? "text-yellow-400/70" : "text-zinc-600"}`}>
            {hasProgress ? "Reprendre" : "Écouter"}
          </span>
          <div className={`w-7 h-7 rounded-full flex items-center justify-center ${track.color} transition-transform group-hover:scale-110`}>
            <Play className="h-3.5 w-3.5 text-black fill-black ml-0.5" />
          </div>
        </div>
      </div>
    </button>
  );
}

function CoherenceCard() {
  return (
    <div className="col-span-2 bg-gradient-to-r from-green-950/60 to-teal-950/60 border border-green-800/40 rounded-2xl p-4 flex items-center gap-4">
      <div className="w-12 h-12 rounded-xl bg-green-400/20 flex items-center justify-center text-2xl shrink-0">
        🌬️
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-0.5">
          <p className="font-bold text-sm text-white">Cohérence cardiaque</p>
          <span className="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-green-400/20 text-green-400">Interactif</span>
        </div>
        <p className="text-[11px] text-zinc-500 leading-snug">Animation de respiration guidée · rythme personnalisable</p>
      </div>
      <div className="w-9 h-9 rounded-full bg-green-400 flex items-center justify-center shrink-0">
        <Wind className="h-4 w-4 text-black" />
      </div>
    </div>
  );
}

// ── Lecteur audio ─────────────────────────────────────────────────────────────

function AudioPlayer({
  track,
  onBack,
}: {
  track: AudioTrack;
  onBack: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [finished, setFinished] = useState(false);
  const restoredRef = useRef(false);

  useWakeLock(isPlaying);

  // Créer l'élément audio
  useEffect(() => {
    enableMixableAudioSession();

    const audio = new Audio(track.file);
    audio.preload = "metadata";
    audioRef.current = audio;

    const onLoaded = () => {
      setDuration(audio.duration);
      setLoaded(true);
      // Restaurer la position sauvegardée
      if (!restoredRef.current) {
        const saved = Number(localStorage.getItem(POSITION_KEY(track.id)) ?? 0);
        if (saved > 5 && saved < audio.duration - 5) {
          audio.currentTime = saved;
          setCurrentTime(saved);
        }
        restoredRef.current = true;
      }
    };

    const onTimeUpdate = () => {
      setCurrentTime(audio.currentTime);
      // Sauvegarder la position toutes les 5 secondes environ
      if (Math.round(audio.currentTime) % 5 === 0) {
        localStorage.setItem(POSITION_KEY(track.id), String(Math.floor(audio.currentTime)));
      }
    };

    const onEnded = () => {
      localStorage.removeItem(POSITION_KEY(track.id));
      setIsPlaying(false);
      setFinished(true);
    };

    const onPlay = () => setIsPlaying(true);
    const onPause = () => {
      setIsPlaying(false);
      localStorage.setItem(POSITION_KEY(track.id), String(Math.floor(audio.currentTime)));
    };

    audio.addEventListener("loadedmetadata", onLoaded);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);

    return () => {
      audio.pause();
      localStorage.setItem(POSITION_KEY(track.id), String(Math.floor(audio.currentTime)));
      audio.removeEventListener("loadedmetadata", onLoaded);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.src = "";
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.file, track.id]);

  // Media Session API (contrôles écran verrouillé)
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: "CDO Coaching",
      artwork: [{ src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    });
    navigator.mediaSession.setActionHandler("play", () => audioRef.current?.play());
    navigator.mediaSession.setActionHandler("pause", () => audioRef.current?.pause());
    navigator.mediaSession.setActionHandler("seekbackward", () => {
      if (audioRef.current) audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 15);
    });
    navigator.mediaSession.setActionHandler("seekforward", () => {
      if (audioRef.current) audioRef.current.currentTime = Math.min(audioRef.current.duration, audioRef.current.currentTime + 15);
    });
    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("seekbackward", null);
      navigator.mediaSession.setActionHandler("seekforward", null);
    };
  }, [track.title]);

  // Quitter la page automatiquement 2 s après la fin
  useEffect(() => {
    if (!finished) return;
    const t = setTimeout(onBack, 2000);
    return () => clearTimeout(t);
  }, [finished, onBack]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !loaded) return;
    if (audio.paused) {
      audio.play();
    } else {
      audio.pause();
    }
  }, [loaded]);

  const rewind = useCallback(() => {
    if (audioRef.current) audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 15);
  }, []);

  const seekTo = useCallback((pct: number) => {
    if (audioRef.current && duration > 0) {
      audioRef.current.currentTime = pct * duration;
    }
  }, [duration]);

  const formatTime = (s: number) => {
    if (!isFinite(s)) return "0:00";
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, "0")}`;
  };

  const progress = duration > 0 ? currentTime / duration : 0;

  return (
    <div className="fixed inset-0 bg-black z-40 flex flex-col">
      {/* Header */}
      <div className="flex items-center gap-2 p-4 pt-safe">
        <Button
          variant="ghost"
          size="icon"
          className="h-9 w-9 text-zinc-400 hover:text-white"
          onClick={onBack}
        >
          <ChevronLeft className="h-5 w-5" />
        </Button>
        <div className="flex-1 min-w-0">
          <CategoryBadge category={track.category} />
        </div>
        <span className="text-xs text-zinc-500">{DURATION_LABELS[track.duration]}</span>
      </div>

      {/* Contenu centré */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 gap-8">
        {/* Icône animée */}
        <div
          className={`w-32 h-32 rounded-full border-2 flex items-center justify-center transition-all duration-700 text-5xl ${
            isPlaying
              ? `${track.color}/20 border-white/20 scale-110`
              : "bg-zinc-900 border-zinc-800"
          }`}
        >
          {track.emoji}
        </div>

        <div className="text-center space-y-2 max-w-xs">
          <h2 className="text-xl font-bold text-white leading-tight">{track.title}</h2>
          <p className="text-sm text-zinc-400">{track.description}</p>
        </div>

        {finished && (
          <p className="text-yellow-400 font-semibold animate-pulse">Terminé ✓</p>
        )}
      </div>

      {/* Contrôles en bas */}
      <div className="px-6 pb-10 pb-safe space-y-6">
        {/* Barre de progression */}
        <div className="space-y-1">
          <div
            className="h-1.5 bg-zinc-800 rounded-full cursor-pointer"
            onClick={e => {
              const rect = e.currentTarget.getBoundingClientRect();
              seekTo((e.clientX - rect.left) / rect.width);
            }}
          >
            <div
              className="h-full bg-yellow-400 rounded-full transition-all"
              style={{ width: `${progress * 100}%` }}
            />
          </div>
          <div className="flex justify-between text-xs text-zinc-500">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
          </div>
        </div>

        {/* Boutons */}
        <div className="flex items-center justify-center gap-8">
          <Button
            variant="ghost"
            size="icon"
            className="h-12 w-12 text-zinc-400 hover:text-white"
            onClick={rewind}
            disabled={!loaded}
          >
            <SkipBack className="h-6 w-6" />
          </Button>

          <Button
            onClick={togglePlay}
            disabled={!loaded || finished}
            className="h-16 w-16 rounded-full bg-yellow-400 hover:bg-yellow-300 text-black"
            size="icon"
          >
            {isPlaying
              ? <Pause className="h-7 w-7 fill-black" />
              : <Play className="h-7 w-7 fill-black ml-0.5" />
            }
          </Button>

          <div className="h-12 w-12" /> {/* placeholder symétrie */}
        </div>

        {!loaded && (
          <p className="text-center text-xs text-zinc-500 animate-pulse">Chargement…</p>
        )}
      </div>
    </div>
  );
}

// ── Page principale ───────────────────────────────────────────────────────────

export default function Meditation() {
  const navigate = useNavigate();
  const [view, setView] = useState<View>("library");
  const [selectedTrack, setSelectedTrack] = useState<AudioTrack | null>(null);
  const [filterCat, setFilterCat] = useState<AudioCategory | "all">("all");
  const [filterDur, setFilterDur] = useState<AudioDuration | "all">("all");

  const filtered = AUDIO_LIBRARY.filter(t => {
    if (filterCat !== "all" && t.category !== filterCat) return false;
    if (filterDur !== "all" && t.duration !== filterDur) return false;
    return true;
  });

  const openPlayer = useCallback((track: AudioTrack) => {
    setSelectedTrack(track);
    setView("player");
  }, []);

  const backToLibrary = useCallback(() => {
    setSelectedTrack(null);
    setView("library");
  }, []);

  if (view === "player" && selectedTrack) {
    return <AudioPlayer track={selectedTrack} onBack={backToLibrary} />;
  }

  if (view === "coherence") {
    return (
      <div className="space-y-6 max-w-2xl mx-auto">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={backToLibrary}>
            <ChevronLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold">Cohérence cardiaque</h1>
            <p className="text-muted-foreground text-sm">Exercice de respiration guidée</p>
          </div>
        </div>
        <CoherenceCardiaque onBack={backToLibrary} />
      </div>
    );
  }

  // ── Vue bibliothèque
  return (
    <div className="max-w-2xl mx-auto space-y-5 pb-10">
      {/* Header */}
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => navigate(-1)}>
          <ChevronLeft className="h-5 w-5" />
        </Button>
        <div>
          <h1 className="text-2xl font-bold">Méditation & Mental</h1>
          <p className="text-muted-foreground text-sm">Audios guidés · {AUDIO_LIBRARY.length + 1} contenus disponibles</p>
        </div>
      </div>

      {/* Filtres catégorie */}
      <div className="flex gap-2 flex-wrap">
        {(["all", "meditation", "prepa-mentale"] as const).map(cat => (
          <button
            key={cat}
            onClick={() => setFilterCat(cat)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
              filterCat === cat
                ? "bg-yellow-400 text-black"
                : "bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
            }`}
          >
            {cat === "all" ? "Tout" : CATEGORY_LABELS[cat]}
          </button>
        ))}
      </div>

      {/* Filtres durée */}
      <div className="flex gap-2 flex-wrap">
        {(["all", 5, 12, 25] as const).map(dur => (
          <button
            key={dur}
            onClick={() => setFilterDur(dur)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
              filterDur === dur
                ? "bg-yellow-400 text-black"
                : "bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
            }`}
          >
            {dur === "all" ? "Toutes durées" : DURATION_LABELS[dur]}
          </button>
        ))}
      </div>

      {/* Grille */}
      <div className="grid grid-cols-2 gap-3">
        {/* Carte cohérence cardiaque (toujours visible si pas de filtre durée/catégorie incompatible) */}
        {(filterCat === "all" || filterCat === "meditation") && filterDur === "all" && (
          <button className="col-span-2" onClick={() => setView("coherence")}>
            <CoherenceCard />
          </button>
        )}

        {filtered.length === 0 && (
          <p className="col-span-2 text-center text-zinc-500 text-sm py-8">
            Aucun audio dans cette sélection.
          </p>
        )}

        {filtered.map((track, i) => (
          <AudioCard key={track.id} track={track} onPlay={() => openPlayer(track)} index={i} />
        ))}
      </div>
    </div>
  );
}
