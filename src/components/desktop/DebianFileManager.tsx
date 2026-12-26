"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  Film,
  FolderPlus,
  HardDrive,
  Home,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  Monitor,
  Music,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Terminal as TerminalIcon,
  Trash2,
  Users,
  FileText,
  X,
} from "lucide-react";
import type { DebianFsEntry } from "@/types/vm";
import { DebianFileIcon, DebianFolderIcon } from "./DesktopIcons";

interface DebianFileManagerProps {
  username: string;
  isVmReady: boolean;
  isVisible: boolean;
  currentPath: string;
  refreshToken: number;
  onNavigatePath: (nextPath: string) => void;
  onListDirectory: (
    dirPath: string,
    includeHidden: boolean
  ) => Promise<DebianFsEntry[] | null>;
  onReadFile: (filePath: string) => Promise<string>;
  onWriteFile: (filePath: string, content: string) => Promise<boolean>;
  onCreateDirectory: (dirPath: string) => Promise<boolean>;
  onCreateFile: (filePath: string) => Promise<boolean>;
  onRenamePath: (oldPath: string, newPath: string) => Promise<boolean>;
  onDeletePath: (targetPath: string, permanent: boolean) => Promise<boolean>;
  onOpenInTerminal: (dirPath: string) => void;
  onSyncFromTerminal: () => Promise<void>;
  storageWriteLocked?: boolean;
  storageLockMessage?: string | null;
  onOpenStorageRecovery?: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function joinPath(base: string, name: string): string {
  const cleanBase = base === "/" ? "" : base.replace(/\/+$/, "");
  return `${cleanBase}/${name.replace(/^\/+/, "")}`;
}

export function DebianFileManager({
  username,
  isVmReady,
  isVisible,
  currentPath,
  refreshToken,
  onNavigatePath,
  onListDirectory,
  onReadFile,
  onWriteFile,
  onCreateDirectory,
  onCreateFile,
  onRenamePath,
  onDeletePath,
  onOpenInTerminal,
  onSyncFromTerminal,
  storageWriteLocked = false,
  storageLockMessage = null,
  onOpenStorageRecovery,
}: DebianFileManagerProps) {
  const homeDir = `/home/${username}`;
  const trashDir = `${homeDir}/.local/share/Trash/files`;

  const [entries, setEntries] = useState<DebianFsEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncTimedOut, setSyncTimedOut] = useState(false);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [showHidden, setShowHidden] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedEntry, setSelectedEntry] = useState<DebianFsEntry | null>(null);
  const [history, setHistory] = useState<string[]>([homeDir]);
  const [historyIdx, setHistoryIdx] = useState(0);

  // Boîte modale création / renommage
  const [promptMode, setPromptMode] = useState<
    null | { kind: "mkdir" | "touch" | "rename"; initialValue: string; target?: DebianFsEntry }
  >(null);
  const [promptValue, setPromptValue] = useState("");
  const [isMutating, setIsMutating] = useState(false);

  // Éditeur texte rapide intégré
  const [editorFile, setEditorFile] = useState<{
    entry: DebianFsEntry;
    content: string;
    saving: boolean;
    dirty: boolean;
  } | null>(null);

  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((cur) => (cur === msg ? null : cur));
    }, 2400);
  }, []);

  const loadCurrentDirectory = useCallback(
    async (silent = false) => {
      if (!isVmReady) return;
      if (!silent) setLoading(true);
      try {
        const list = await onListDirectory(currentPath, showHidden);
        if (list === null) {
          setSyncTimedOut(true);
          return;
        }
        setSyncTimedOut(false);
        setEntries(list);
        setSelectedEntry((prev) =>
          prev ? list.find((item) => item.path === prev.path) ?? null : null
        );
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [currentPath, isVmReady, onListDirectory, showHidden]
  );

  useEffect(() => {
    void loadCurrentDirectory(false);
  }, [loadCurrentDirectory, refreshToken]);

  // Synchronisation automatique en direct (toutes les 2,5 s uniquement quand la fenêtre Fichiers est visible)
  useEffect(() => {
    if (!isVmReady || !isVisible || editorFile || promptMode || isMutating) {
      return;
    }
    const timer = window.setInterval(() => {
      void loadCurrentDirectory(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [editorFile, isMutating, isVisible, isVmReady, loadCurrentDirectory, promptMode]);

  const navigate = useCallback(
    (targetPath: string, pushHistory = true) => {
      const normalized = targetPath.startsWith("/") ? targetPath : homeDir;
      setSelectedEntry(null);
      setSearchQuery("");
      onNavigatePath(normalized);
      if (pushHistory) {
        setHistory((prev) => {
          const sliced = prev.slice(0, historyIdx + 1);
          if (sliced[sliced.length - 1] === normalized) return sliced;
          const next = [...sliced, normalized];
          setHistoryIdx(next.length - 1);
          return next;
        });
      }
    },
    [historyIdx, homeDir, onNavigatePath]
  );

  const canGoBack = historyIdx > 0;
  const canGoForward = historyIdx < history.length - 1;

  const handleBack = () => {
    if (!canGoBack) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    navigate(history[nextIdx], false);
  };

  const handleForward = () => {
    if (!canGoForward) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    navigate(history[nextIdx], false);
  };

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.name.toLowerCase().includes(q));
  }, [entries, searchQuery]);

  const sidebarPlaces = useMemo(
    () => [
      { label: "Dossier personnel", path: homeDir, icon: Home },
      { label: "Bureau", path: `${homeDir}/Bureau`, icon: Monitor },
      { label: "Documents", path: `${homeDir}/Documents`, icon: FileText },
      { label: "Images", path: `${homeDir}/Images`, icon: ImageIcon },
      { label: "Modèles", path: `${homeDir}/Modèles`, icon: Sparkles },
      { label: "Musique", path: `${homeDir}/Musique`, icon: Music },
      { label: "Public", path: `${homeDir}/Public`, icon: Users },
      { label: "Téléchargements", path: `${homeDir}/Téléchargements`, icon: Download },
      { label: "Vidéos", path: `${homeDir}/Vidéos`, icon: Film },
      { label: "Corbeille", path: trashDir, icon: Trash2 },
    ],
    [homeDir, trashDir]
  );

  // Fil d'Ariane (breadcrumbs)
  const breadcrumbs = useMemo(() => {
    if (currentPath === homeDir) {
      return [{ label: "Dossier personnel", path: homeDir }];
    }
    if (currentPath.startsWith(`${homeDir}/`)) {
      const rel = currentPath.slice(homeDir.length + 1).split("/").filter(Boolean);
      const crumbs = [{ label: "Dossier personnel", path: homeDir }];
      let acc = homeDir;
      for (const seg of rel) {
        acc = `${acc}/${seg}`;
        crumbs.push({ label: seg, path: acc });
      }
      return crumbs;
    }
    const parts = currentPath.split("/").filter(Boolean);
    const crumbs = [{ label: "Système (/)", path: "/" }];
    let acc = "";
    for (const seg of parts) {
      acc = `${acc}/${seg}`;
      crumbs.push({ label: seg, path: acc });
    }
    return crumbs;
  }, [currentPath, homeDir]);

  const handleOpenEntry = useCallback(
    async (entry: DebianFsEntry) => {
      if (entry.type === "dir") {
        navigate(entry.path);
        return;
      }
      setLoading(true);
      try {
        const content = await onReadFile(entry.path);
        setEditorFile({ entry, content, saving: false, dirty: false });
      } finally {
        setLoading(false);
      }
    },
    [navigate, onReadFile]
  );

  const handleConfirmPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptMode) return;
    if (storageWriteLocked) {
      setPromptMode(null);
      showNotice("Stockage plein : écriture bloquée (changez de stockage ou libérez de l'espace)");
      onOpenStorageRecovery?.();
      return;
    }
    const trimmed = promptValue.trim();
    if (!trimmed || trimmed.includes("/")) return;

    setIsMutating(true);
    try {
      let ok = false;
      if (promptMode.kind === "mkdir") {
        ok = await onCreateDirectory(joinPath(currentPath, trimmed));
        if (ok) showNotice(`Dossier « ${trimmed} » créé`);
      } else if (promptMode.kind === "touch") {
        ok = await onCreateFile(joinPath(currentPath, trimmed));
        if (ok) showNotice(`Fichier « ${trimmed} » créé`);
      } else if (promptMode.kind === "rename" && promptMode.target) {
        const parentDir =
          promptMode.target.path.slice(
            0,
            promptMode.target.path.lastIndexOf("/")
          ) || "/";
        ok = await onRenamePath(
          promptMode.target.path,
          joinPath(parentDir, trimmed)
        );
        if (ok) showNotice(`Renommé en « ${trimmed} »`);
      }
      setPromptMode(null);
      setPromptValue("");
      if (ok) {
        await loadCurrentDirectory(false);
      } else {
        showNotice("Impossible d'appliquer l'action dans Debian — réessayez");
      }
    } finally {
      setIsMutating(false);
    }
  };

  const handleDeleteSelected = async (entry: DebianFsEntry) => {
    setIsMutating(true);
    try {
      const permanent = currentPath === trashDir;
      const ok = await onDeletePath(entry.path, permanent);
      if (ok) {
        showNotice(
          permanent
            ? `« ${entry.name} » supprimé définitivement`
            : `« ${entry.name} » déplacé dans la Corbeille`
        );
        setSelectedEntry(null);
        await loadCurrentDirectory(false);
      } else {
        showNotice("Échec de la suppression dans Debian — réessayez");
      }
    } finally {
      setIsMutating(false);
    }
  };

  const handleSaveEditor = async () => {
    if (!editorFile) return;
    if (storageWriteLocked) {
      showNotice("Stockage plein : impossible d'enregistrer ce fichier");
      onOpenStorageRecovery?.();
      return;
    }
    setEditorFile((prev) => (prev ? { ...prev, saving: true } : null));
    const ok = await onWriteFile(editorFile.entry.path, editorFile.content);
    setEditorFile((prev) =>
      prev ? { ...prev, saving: false, dirty: ok ? false : prev.dirty } : null
    );
    if (ok) {
      showNotice(`Fichier « ${editorFile.entry.name} » enregistré`);
      await loadCurrentDirectory(false);
    } else {
      showNotice("Échec de l'enregistrement dans Debian — réessayez");
    }
  };

  return (
    <div className="flex flex-col sm:flex-row flex-1 min-h-0 bg-[#151820] text-neutral-100 select-none">
      {/* Barre rapide horizontale des dossiers sur téléphone (< sm) */}
      <nav
        aria-label="Emplacements rapides"
        className="flex sm:hidden items-center gap-1.5 px-2.5 py-2 bg-[#1e222b] border-b border-white/10 overflow-x-auto shrink-0"
      >
        {sidebarPlaces.map((place) => {
          const Icon = place.icon;
          const active = currentPath === place.path;
          return (
            <button
              key={place.path}
              type="button"
              onClick={() => navigate(place.path)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                active
                  ? "bg-sky-500/25 text-white border border-sky-400/40"
                  : "bg-white/5 text-neutral-300 border border-white/10"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0 text-sky-400/90" />
              <span>{place.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => navigate("/")}
          className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
            currentPath === "/"
              ? "bg-sky-500/25 text-white border border-sky-400/40"
              : "bg-white/5 text-neutral-300 border border-white/10"
          }`}
        >
          <HardDrive className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
          <span>/</span>
        </button>
      </nav>

      {/* Barre latérale gauche sombre translucide sur tablette & PC (>= sm) */}
      <aside className="hidden sm:flex w-44 md:w-52 shrink-0 bg-[#1e222b] border-r border-white/10 flex-col py-2.5 px-2 overflow-y-auto">
        <div className="space-y-0.5">
          {sidebarPlaces.map((place) => {
            const Icon = place.icon;
            const active = currentPath === place.path;
            return (
              <button
                key={place.path}
                type="button"
                onClick={() => navigate(place.path)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-white/12 text-white shadow-sm"
                    : "text-neutral-300 hover:bg-white/6 hover:text-white"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0 text-sky-400/90" />
                <span className="truncate">{place.label}</span>
              </button>
            );
          })}
        </div>

        <div className="my-2.5 border-t border-white/10" />

        <button
          type="button"
          onClick={() => navigate("/")}
          className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            currentPath === "/"
              ? "bg-white/12 text-white"
              : "text-neutral-300 hover:bg-white/6 hover:text-white"
          }`}
        >
          <HardDrive className="w-4 h-4 shrink-0 text-neutral-400" />
          <span className="truncate">Disque Debian (/)</span>
        </button>

        <div className="mt-auto pt-3 px-1">
          <button
            type="button"
            onClick={() => void onSyncFromTerminal()}
            className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 px-2 py-1.5 text-[11px] text-neutral-300 hover:text-white transition-colors cursor-pointer"
            title="Suivre le dossier courant du terminal (pwd)"
          >
            <TerminalIcon className="w-3.5 h-3.5 text-sky-400" />
            <span className="truncate">Suivre le terminal</span>
          </button>
        </div>
      </aside>

      {/* Panneau principal */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Barre d'outils chemin + recherche + actions */}
        <div className="h-11 shrink-0 px-3 border-b border-white/10 bg-[#1a1e26] flex items-center gap-2">
          {/* Navigation Précédent / Suivant */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={handleBack}
              disabled={!canGoBack}
              className="p-1.5 rounded-md hover:bg-white/10 disabled:opacity-30 transition-colors cursor-pointer"
              title="Précédent"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleForward}
              disabled={!canGoForward}
              className="p-1.5 rounded-md hover:bg-white/10 disabled:opacity-30 transition-colors cursor-pointer"
              title="Suivant"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Barre d'adresse / Fil d'Ariane */}
          <div className="flex-1 min-w-0 flex items-center gap-1 bg-black/30 border border-white/10 rounded-lg px-2.5 py-1 overflow-x-auto text-xs">
            <Home className="w-3.5 h-3.5 text-neutral-400 shrink-0 mr-0.5" />
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={crumb.path}>
                {idx > 0 && <span className="text-neutral-500">/</span>}
                <button
                  type="button"
                  onClick={() => navigate(crumb.path)}
                  className={`truncate hover:text-sky-300 transition-colors cursor-pointer ${
                    idx === breadcrumbs.length - 1
                      ? "font-semibold text-white"
                      : "text-neutral-400"
                  }`}
                >
                  {crumb.label}
                </button>
              </React.Fragment>
            ))}
          </div>

          {/* Filtre rapide */}
          <div className="hidden lg:flex items-center gap-1.5 bg-black/25 border border-white/10 rounded-lg px-2 py-1 w-36">
            <Search className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrer..."
              className="bg-transparent text-xs text-white placeholder:text-neutral-500 outline-none w-full"
            />
          </div>

          {/* Actions dossier / fichier / terminal / affichage */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={storageWriteLocked}
              onClick={() => {
                if (storageWriteLocked) {
                  onOpenStorageRecovery?.();
                  return;
                }
                setPromptValue("");
                setPromptMode({ kind: "mkdir", initialValue: "" });
              }}
              className="p-1.5 rounded-md hover:bg-white/10 disabled:opacity-35 text-neutral-200 transition-colors cursor-pointer disabled:cursor-not-allowed"
              title={
                storageWriteLocked
                  ? "Stockage plein : création bloquée"
                  : "Nouveau dossier"
              }
            >
              <FolderPlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={storageWriteLocked}
              onClick={() => {
                if (storageWriteLocked) {
                  onOpenStorageRecovery?.();
                  return;
                }
                setPromptValue("");
                setPromptMode({ kind: "touch", initialValue: "" });
              }}
              className="p-1.5 rounded-md hover:bg-white/10 disabled:opacity-35 text-neutral-200 transition-colors cursor-pointer disabled:cursor-not-allowed"
              title={
                storageWriteLocked
                  ? "Stockage plein : création bloquée"
                  : "Nouveau fichier"
              }
            >
              <FilePlus2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onOpenInTerminal(currentPath)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/25 text-sky-300 text-[11px] font-medium transition-colors cursor-pointer"
              title="Ouvrir ce dossier dans le Terminal (cd)"
            >
              <TerminalIcon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Terminal ici</span>
            </button>
            <button
              type="button"
              onClick={() => setShowHidden((v) => !v)}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                showHidden
                  ? "bg-white/15 text-sky-300"
                  : "hover:bg-white/10 text-neutral-400"
              }`}
              title={showHidden ? "Masquer les fichiers cachés" : "Afficher les fichiers cachés"}
            >
              {showHidden ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === "grid" ? "list" : "grid"))}
              className="p-1.5 rounded-md hover:bg-white/10 text-neutral-300 transition-colors cursor-pointer"
              title={viewMode === "grid" ? "Vue liste" : "Vue icônes"}
            >
              {viewMode === "grid" ? (
                <List className="w-4 h-4" />
              ) : (
                <LayoutGrid className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void loadCurrentDirectory()}
              className="p-1.5 rounded-md hover:bg-white/10 text-neutral-300 transition-colors cursor-pointer"
              title="Rafraîchir depuis Debian"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-sky-400" : ""}`} />
            </button>
          </div>
        </div>

        {/* Bandeau lecture seule si stockage plein */}
        {storageWriteLocked && (
          <div className="px-3 py-2 bg-red-500/15 border-b border-red-500/35 text-red-200 flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5 truncate">
              <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
              <span className="truncate">
                {storageLockMessage ||
                  "Stockage plein — lecture seule (création et modification bloquées)."}
              </span>
            </span>
            {onOpenStorageRecovery && (
              <button
                type="button"
                onClick={onOpenStorageRecovery}
                className="shrink-0 px-2.5 py-1 rounded-md bg-red-500 hover:bg-red-400 text-white text-[11px] font-bold cursor-pointer"
              >
                Résoudre
              </button>
            )}
          </div>
        )}

        {/* Formulaire inline Nouveau dossier / Nouveau fichier / Renommer */}
        {promptMode && (
          <form
            onSubmit={(e) => void handleConfirmPrompt(e)}
            className="px-3 py-2 bg-[#222733] border-b border-sky-400/30 flex items-center gap-2"
          >
            <span className="text-xs font-medium text-sky-300 shrink-0">
              {promptMode.kind === "mkdir"
                ? "Nouveau dossier :"
                : promptMode.kind === "touch"
                  ? "Nouveau fichier :"
                  : `Renommer « ${promptMode.target?.name} » :`}
            </span>
            <input
              autoFocus
              type="text"
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              placeholder={
                promptMode.kind === "mkdir" ? "ex. TP1" : "ex. main.c"
              }
              className="flex-1 bg-black/40 border border-white/15 rounded-md px-2.5 py-1 text-xs text-white outline-none focus:border-sky-400"
            />
            <button
              type="submit"
              disabled={isMutating || !promptValue.trim()}
              className="px-3 py-1 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-xs font-semibold text-slate-950 cursor-pointer"
            >
              Valider
            </button>
            <button
              type="button"
              onClick={() => setPromptMode(null)}
              className="p-1 rounded-md hover:bg-white/10 text-neutral-400 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </form>
        )}

        {/* Zone principale (Grille ou Liste ou Éditeur rapide) */}
        <div
          className="relative flex-1 min-h-0 overflow-y-auto p-4"
          onClick={() => setSelectedEntry(null)}
        >
          {editorFile ? (
            <div
              className="h-full flex flex-col rounded-xl border border-white/12 bg-[#0f131b] overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="h-10 px-3 bg-[#1d222e] border-b border-white/10 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                  <span className="text-xs font-terminal font-semibold truncate">
                    {editorFile.entry.path}
                    {editorFile.dirty ? " *" : ""}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleSaveEditor()}
                    disabled={
                      storageWriteLocked ||
                      editorFile.saving ||
                      !editorFile.dirty
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-xs font-semibold text-slate-950 cursor-pointer disabled:cursor-not-allowed"
                    title={
                      storageWriteLocked
                        ? "Stockage plein : enregistrement bloqué"
                        : "Enregistrer dans Debian"
                    }
                  >
                    {editorFile.saving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    Enregistrer
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorFile(null)}
                    className="p-1 rounded-md hover:bg-white/10 text-neutral-300 cursor-pointer"
                    title="Fermer l'éditeur"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <textarea
                value={editorFile.content}
                onChange={(e) =>
                  setEditorFile((prev) =>
                    prev
                      ? { ...prev, content: e.target.value, dirty: true }
                      : null
                  )
                }
                spellCheck={false}
                className="flex-1 w-full p-3 bg-transparent font-terminal text-xs leading-relaxed text-neutral-100 outline-none resize-none select-text"
              />
            </div>
          ) : !isVmReady ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-neutral-400 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
              <span>En attente du démarrage de Debian...</span>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-neutral-400 text-xs">
              <DebianFolderIcon name="empty" className="w-16 h-14 opacity-40" />
              <span>
                {loading
                  ? "Lecture du répertoire Debian..."
                  : syncTimedOut
                    ? "Synchronisation Debian occupée — cliquez sur Rafraîchir."
                    : searchQuery
                      ? "Aucun fichier ne correspond à la recherche."
                      : "Ce dossier est vide."}
              </span>
            </div>
          ) : viewMode === "grid" ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-3">
              {filteredEntries.map((entry) => {
                const isSelected = selectedEntry?.path === entry.path;
                return (
                  <button
                    key={entry.path}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedEntry(entry);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      void handleOpenEntry(entry);
                    }}
                    className={`group flex flex-col items-center gap-1.5 p-2.5 rounded-xl border transition-all cursor-pointer text-center ${
                      isSelected
                        ? "bg-sky-500/20 border-sky-400/60 shadow-md"
                        : "border-transparent hover:bg-white/6"
                    }`}
                  >
                    {entry.type === "dir" ? (
                      <DebianFolderIcon
                        name={entry.name}
                        className="w-16 h-14 drop-shadow-[0_6px_12px_rgba(0,0,0,0.45)] group-hover:scale-105 transition-transform"
                      />
                    ) : (
                      <DebianFileIcon
                        name={entry.name}
                        className="w-14 h-14 drop-shadow-[0_6px_12px_rgba(0,0,0,0.45)] group-hover:scale-105 transition-transform"
                      />
                    )}
                    <span className="text-xs font-medium text-neutral-100 leading-tight break-words line-clamp-2 w-full">
                      {entry.name}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-0.5">
              {filteredEntries.map((entry) => {
                const isSelected = selectedEntry?.path === entry.path;
                return (
                  <button
                    key={entry.path}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedEntry(entry);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      void handleOpenEntry(entry);
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-sky-500/20 text-white"
                        : "hover:bg-white/6 text-neutral-200"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {entry.type === "dir" ? (
                        <DebianFolderIcon name={entry.name} className="w-6 h-5 shrink-0" />
                      ) : (
                        <DebianFileIcon name={entry.name} className="w-5 h-5 shrink-0" />
                      )}
                      <span className="truncate font-medium">{entry.name}</span>
                    </div>
                    <div className="flex items-center gap-4 shrink-0 text-[11px] font-terminal text-neutral-400">
                      <span className="hidden sm:inline">{entry.permissions}</span>
                      <span className="w-16 text-right">
                        {entry.type === "dir" ? "Dossier" : formatSize(entry.sizeBytes)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Barre inférieure contextuelle (élément sélectionné / notifications) */}
        <div className="h-9 shrink-0 px-3 border-t border-white/10 bg-[#1a1e26] flex items-center justify-between gap-2 text-[11px] text-neutral-400">
          {selectedEntry ? (
            <>
              <span className="truncate text-neutral-200 font-medium">
                {selectedEntry.name} ·{" "}
                <span className="font-terminal text-neutral-400">
                  {selectedEntry.type === "dir"
                    ? "Dossier"
                    : formatSize(selectedEntry.sizeBytes)}
                </span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleOpenEntry(selectedEntry)}
                  className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/15 text-neutral-100 cursor-pointer"
                >
                  {selectedEntry.type === "dir" ? "Ouvrir" : "Éditer"}
                </button>
                {selectedEntry.type === "dir" && (
                  <button
                    type="button"
                    onClick={() => onOpenInTerminal(selectedEntry.path)}
                    className="px-2 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 cursor-pointer"
                  >
                    Terminal ici
                  </button>
                )}
                <button
                  type="button"
                  disabled={storageWriteLocked}
                  onClick={() => {
                    if (storageWriteLocked) {
                      onOpenStorageRecovery?.();
                      return;
                    }
                    setPromptValue(selectedEntry.name);
                    setPromptMode({
                      kind: "rename",
                      initialValue: selectedEntry.name,
                      target: selectedEntry,
                    });
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 hover:bg-white/15 disabled:opacity-35 text-neutral-200 cursor-pointer disabled:cursor-not-allowed"
                  title={
                    storageWriteLocked
                      ? "Stockage plein : renommage bloqué"
                      : "Renommer"
                  }
                >
                  <Pencil className="w-3 h-3" />
                  Renommer
                </button>
                <button
                  type="button"
                  disabled={isMutating}
                  onClick={() => void handleDeleteSelected(selectedEntry)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  Supprimer
                </button>
              </div>
            </>
          ) : (
            <>
              <span>
                {filteredEntries.length} élément{filteredEntries.length > 1 ? "s" : ""} ·{" "}
                <span className="font-terminal">{currentPath}</span>
              </span>
              {statusNotice && (
                <span className="text-emerald-400 font-medium truncate">
                  {statusNotice}
                </span>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
