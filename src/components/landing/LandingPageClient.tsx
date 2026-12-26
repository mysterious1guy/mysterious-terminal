"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderCheck,
  FolderPlus,
  HardDrive,
  History,
  KeyRound,
  Loader2,
  Lock,
  MessageSquarePlus,
  Pencil,
  Server,
  ShieldCheck,
  Tag,
  Terminal,
  Trash2,
  User,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { DEFAULT_CREDENTIALS, getVMRuntimeConfig } from "@/lib/config";
import { opfsStorage } from "@/lib/storage/opfs-storage";
import {
  clearStoredStorageChoice,
  loadStoredStorageChoice,
  loadUserPreferences,
  saveLaunchIntent,
  saveStoredStorageChoice,
  saveUserPreferences,
  validateLinuxHostname,
  validateLinuxUsername,
  validatePassword,
} from "@/lib/vm/session-intent";
import { usePwa } from "@/components/pwa/PwaContext";
import { FeedbackModal } from "@/components/feedback/FeedbackModal";
import { ConfirmDeleteSessionModal } from "@/components/storage/ConfirmDeleteSessionModal";
import { StorageUpdateModal } from "@/components/storage/StorageUpdateModal";
import { ThemeToggleButton } from "@/components/theme/ThemeToggleButton";
import {
  connectGoogleDrive,
  deleteHomeArchiveFromDrive,
  isGoogleDriveConfigured,
  loadGoogleDriveState,
  subscribeGoogleDriveAuthUpdates,
  type GoogleDriveConnectionState,
} from "@/lib/storage/google-drive-sync";
import {
  deleteWorkspaceSubdirOnPc,
  detectPcFolderBlockInfo,
  getLinkedPcFolder,
  getWorkspaceFolderName,
  isPcFolderSyncSupported,
  pickAndLinkPcFolder,
  unlinkPcFolder,
  type LinkedPcFolderInfo,
  type PcFolderBlockInfo,
} from "@/lib/storage/pc-folder-sync";
import {
  broadcastAppSync,
  subscribeAppSync,
} from "@/lib/storage/tab-sync";
import { PcFolderBrowserTip } from "@/components/storage/PcFolderBrowserTip";
import { GoogleDriveIcon } from "@/components/storage/GoogleDriveIcon";
import type {
  SavedSessionMetadata,
  StoragePreferenceMode,
  UserHomeArchiveMetadata,
} from "@/types/vm";

function formatBytesSmart(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function formatDateFR(iso: string): string {
  try {
    return new Date(iso).toLocaleString("fr-FR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function LandingPageClient() {
  const router = useRouter();
  const {
    isOnline,
    canInstallPwa,
    promptInstallPwa,
  } = usePwa();

  const [sessionName, setSessionName] = useState<string>("");
  const [username, setUsername] = useState<string>(DEFAULT_CREDENTIALS.username);
  const [hostname, setHostname] = useState<string>(DEFAULT_CREDENTIALS.hostname);
  const [userPassword, setUserPassword] = useState("debian");
  const [rootPassword, setRootPassword] = useState("root");
  // Mots de passe par défaut affichés en clair au départ, puis masqués dès que l'utilisateur les modifie
  const [showUserPwd, setShowUserPwd] = useState(true);
  const [showRootPwd, setShowRootPwd] = useState(true);
  const userPwdEditedRef = useRef(false);
  const rootPwdEditedRef = useRef(false);
  const userPwdManualToggleRef = useRef(false);
  const rootPwdManualToggleRef = useRef(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [savedSession, setSavedSession] = useState<SavedSessionMetadata | null>(
    null
  );
  const [savedHome, setSavedHome] = useState<UserHomeArchiveMetadata | null>(
    null
  );
  const [checkingSession, setCheckingSession] = useState(true);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [linkedPcFolder, setLinkedPcFolder] = useState<LinkedPcFolderInfo | null>(
    null
  );
  const [pcSyncSupported, setPcSyncSupported] = useState(false);
  const [pcBlockInfo, setPcBlockInfo] = useState<PcFolderBlockInfo | null>(null);
  const [showPcBlockTip, setShowPcBlockTip] = useState(false);
  const [driveConfigured, setDriveConfigured] = useState(false);
  const [driveState, setDriveState] =
    useState<GoogleDriveConnectionState | null>(null);
  const [selectedStorageMode, setSelectedStorageMode] =
    useState<StoragePreferenceMode>("browser");
  const [storagePickerBusy, setStoragePickerBusy] = useState<
    null | "pc-folder" | "google-drive"
  >(null);
  const [storageHint, setStorageHint] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [editingSessionName, setEditingSessionName] = useState(false);
  const [draftSessionName, setDraftSessionName] = useState("");
  const storagePickerAbortRef = useRef<AbortController | null>(null);

  const cancelStoragePicker = () => {
    storagePickerAbortRef.current?.abort();
    storagePickerAbortRef.current = null;
    setStoragePickerBusy(null);
    setStorageHint(
      "Sélection annulée. Vous pouvez choisir Google Drive, le navigateur (~2 Go) ou réessayer."
    );
  };

  useEffect(() => {
    const prefs = loadUserPreferences();
    if (prefs.sessionName) setSessionName(prefs.sessionName);
    if (prefs.username) setUsername(prefs.username);
    if (prefs.hostname) setHostname(prefs.hostname);

    const pcOk = isPcFolderSyncSupported();
    const driveOk = isGoogleDriveConfigured();
    setPcSyncSupported(pcOk);
    setDriveConfigured(driveOk);
    if (!pcOk) {
      void detectPcFolderBlockInfo().then((info) => setPcBlockInfo(info));
    }

    const savedChoice = loadStoredStorageChoice();
    const initialDrive = loadGoogleDriveState();
    setDriveState(initialDrive);

    const runtimeConfig = getVMRuntimeConfig();
    let active = true;
    void opfsStorage
      .purgeIncompatibleLegacyCaches({
        expectedDiskSha256: runtimeConfig.debianImageSha256,
        expectedStateUrl: runtimeConfig.debianStateUrl,
      })
      .then(async (purged) => {
        if (purged.preservedCredentials) {
          saveUserPreferences(purged.preservedCredentials);
          if (active) {
            setUsername(purged.preservedCredentials.username);
            setHostname(purged.preservedCredentials.hostname);
          }
        }
        const [meta, homeMeta, pcFolder] = await Promise.all([
          opfsStorage.getSavedSessionMetadata(),
          opfsStorage.getUserHomeArchiveMetadata(),
          getLinkedPcFolder(prefs.username || DEFAULT_CREDENTIALS.username),
        ]);
        if (active) {
          setSavedSession(meta);
          setSavedHome(homeMeta);
          setLinkedPcFolder(pcFolder);
          if (
            savedChoice === "google-drive" &&
            driveOk &&
            initialDrive &&
            !initialDrive.needsReconnect
          ) {
            setSelectedStorageMode("google-drive");
          } else if (savedChoice === "pc-folder" && pcOk && pcFolder) {
            setSelectedStorageMode("pc-folder");
          } else if (driveOk && initialDrive && !initialDrive.needsReconnect) {
            setSelectedStorageMode("google-drive");
          } else if (pcOk && pcFolder) {
            setSelectedStorageMode("pc-folder");
          } else {
            setSelectedStorageMode("browser");
          }
        }
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Synchronisation temps réel entre onglets sur le même appareil (BroadcastChannel + retour sur l'onglet)
  useEffect(() => {
    const refreshFromSharedStorage = async () => {
      const prefs = loadUserPreferences();
      const [meta, homeMeta, pcFolder] = await Promise.all([
        opfsStorage.getSavedSessionMetadata(),
        opfsStorage.getUserHomeArchiveMetadata(),
        getLinkedPcFolder(prefs.username || DEFAULT_CREDENTIALS.username),
      ]);
      setSavedSession(meta);
      setSavedHome(homeMeta);
      setLinkedPcFolder(pcFolder);
      setDriveState(loadGoogleDriveState());
      const choice = loadStoredStorageChoice();
      if (choice) {
        setSelectedStorageMode(choice);
      }
    };

    const unsub = subscribeAppSync((msg) => {
      if (
        msg.type === "session-saved" ||
        msg.type === "storage-changed" ||
        msg.type === "session-deleted"
      ) {
        void refreshFromSharedStorage();
      }
    });

    const unsubDrive = subscribeGoogleDriveAuthUpdates((conn) => {
      setDriveState(conn);
      if (conn && !conn.needsReconnect) {
        setStoragePickerBusy((prev) => (prev === "google-drive" ? null : prev));
        setSelectedStorageMode((prev) => {
          if (prev === "google-drive") {
            saveStoredStorageChoice("google-drive");
            return "google-drive";
          }
          return prev;
        });
      }
    });

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshFromSharedStorage();
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      unsub();
      unsubDrive();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const handleSelectStorageOption = async (mode: StoragePreferenceMode) => {
    setStorageHint(null);
    setShowPcBlockTip(false);
    setFormError(null);

    if (mode === "browser") {
      setSelectedStorageMode("browser");
      saveStoredStorageChoice("browser");
      return;
    }

    if (mode === "pc-folder") {
      if (!pcSyncSupported) {
        setShowPcBlockTip(true);
        if (!pcBlockInfo) {
          const info = await detectPcFolderBlockInfo();
          setPcBlockInfo(info);
        }
        return;
      }
      setSelectedStorageMode("pc-folder");
      const currentPc =
        linkedPcFolder ??
        (await getLinkedPcFolder(username.trim() || DEFAULT_CREDENTIALS.username));
      if (currentPc) {
        setLinkedPcFolder(currentPc);
        saveStoredStorageChoice("pc-folder");
        return;
      }
      const abortCtrl = new AbortController();
      storagePickerAbortRef.current = abortCtrl;
      setStoragePickerBusy("pc-folder");
      setStorageHint(
        "Astuce : créez ou choisissez un sous-dossier (ex. Documents/SimpleVM) — le navigateur bloque la sélection directe de Documents, Bureau ou Téléchargements."
      );
      try {
        const info = await pickAndLinkPcFolder(
          username.trim() || DEFAULT_CREDENTIALS.username,
          abortCtrl.signal
        );
        if (info) {
          setLinkedPcFolder(info);
          saveStoredStorageChoice("pc-folder");
          broadcastAppSync("storage-changed");
          setStorageHint(
            `Dossier ${info.parentName}/${info.workspaceFolderName} prêt pour cette session.`
          );
        } else {
          setStorageHint(null);
        }
      } catch (err) {
        setStorageHint(
          err instanceof Error
            ? err.message
            : "Impossible d'autoriser ce dossier sur votre PC."
        );
      } finally {
        if (storagePickerAbortRef.current === abortCtrl) {
          storagePickerAbortRef.current = null;
        }
        setStoragePickerBusy(null);
      }
      return;
    }

    if (mode === "google-drive") {
      if (!driveConfigured) {
        setStorageHint(
          "La synchronisation Google Drive est prête côté serveur et sera active dès l'ajout de la clé OAuth Google Cloud (Client ID)."
        );
        return;
      }
      // Toujours relire l'état le plus récent (évite toute redemande après un changement de compte)
      const freshDrive = loadGoogleDriveState();
      setDriveState(freshDrive);
      setSelectedStorageMode("google-drive");

      if (freshDrive && !freshDrive.needsReconnect) {
        saveStoredStorageChoice("google-drive");
        setStorageHint(
          `Google Drive actif (${freshDrive.email || "compte vérifié"}) — cliquez sur « Changer de compte » ci-dessus pour utiliser un autre compte Google.`
        );
        return;
      }

      const abortCtrl = new AbortController();
      storagePickerAbortRef.current = abortCtrl;
      setStoragePickerBusy("google-drive");
      setStorageHint(
        "Choisissez votre compte Google dans la fenêtre qui vient de s'ouvrir, puis autorisez l'accès Google Drive..."
      );
      try {
        const res = await connectGoogleDrive("/", abortCtrl.signal);
        if (res.redirected) return;
        if (res.ok && res.connection) {
          setDriveState(res.connection);
          saveStoredStorageChoice("google-drive");
          broadcastAppSync("storage-changed");
          setStorageHint(
            `Google Drive connecté (${res.connection.email || "compte actif"}) — sauvegarde automatique dans le dossier SIMPLE VM.`
          );
        } else if (!res.cancelled) {
          setStorageHint(
            res.error || "Impossible de connecter Google Drive."
          );
        } else {
          setStorageHint(null);
        }
      } finally {
        if (storagePickerAbortRef.current === abortCtrl) {
          storagePickerAbortRef.current = null;
        }
        setStoragePickerBusy(null);
      }
    }
  };

  const handleSwitchDriveAccountForForm = async () => {
    if (!driveConfigured) return;
    const abortCtrl = new AbortController();
    storagePickerAbortRef.current = abortCtrl;
    setStoragePickerBusy("google-drive");
    setStorageHint(
      "Sélectionnez le nouveau compte Google dans la fenêtre qui vient de s'ouvrir..."
    );
    try {
      const res = await connectGoogleDrive("/", abortCtrl.signal);
      if (res.redirected) return;
      if (res.ok && res.connection) {
        setDriveState(res.connection);
        setSelectedStorageMode("google-drive");
        saveStoredStorageChoice("google-drive");
        broadcastAppSync("storage-changed");
        setStorageHint(
          `Compte Google Drive mis à jour : ${res.connection.email || "compte actif"}.`
        );
      } else if (!res.cancelled) {
        setStorageHint(
          res.error || "Impossible de changer de compte Google Drive."
        );
      } else {
        setStorageHint(null);
      }
    } finally {
      if (storagePickerAbortRef.current === abortCtrl) {
        storagePickerAbortRef.current = null;
      }
      setStoragePickerBusy(null);
    }
  };

  const handleRepickPcFolderForForm = async () => {
    if (!pcSyncSupported) return;
    const abortCtrl = new AbortController();
    storagePickerAbortRef.current = abortCtrl;
    setStoragePickerBusy("pc-folder");
    setStorageHint(
      "Astuce : créez ou choisissez un sous-dossier (ex. Documents/SimpleVM) — le navigateur bloque la sélection directe de Documents, Bureau ou Téléchargements."
    );
    try {
      const info = await pickAndLinkPcFolder(
        username.trim() || DEFAULT_CREDENTIALS.username,
        abortCtrl.signal
      );
      if (info) {
        setLinkedPcFolder(info);
        setSelectedStorageMode("pc-folder");
        saveStoredStorageChoice("pc-folder");
        broadcastAppSync("storage-changed");
        setStorageHint(
          `Dossier ${info.parentName}/${info.workspaceFolderName} sélectionné.`
        );
      } else {
        setStorageHint(null);
      }
    } catch (err) {
      setStorageHint(
        err instanceof Error ? err.message : "Impossible d'autoriser ce dossier."
      );
    } finally {
      if (storagePickerAbortRef.current === abortCtrl) {
        storagePickerAbortRef.current = null;
      }
      setStoragePickerBusy(null);
    }
  };

  const handleLaunchFresh = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const userErr = validateLinuxUsername(username);
    if (userErr) {
      setFormError(userErr);
      return;
    }
    const hostErr = validateLinuxHostname(hostname);
    if (hostErr) {
      setFormError(hostErr);
      return;
    }
    const userPwdErr = validatePassword(userPassword, "mot de passe utilisateur");
    if (userPwdErr) {
      setFormError(userPwdErr);
      return;
    }
    const rootPwdErr = validatePassword(rootPassword, "mot de passe root");
    if (rootPwdErr) {
      setFormError(rootPwdErr);
      return;
    }

    // Vérifie que le mode de stockage choisi pour cette nouvelle session est bien prêt
    if (selectedStorageMode === "pc-folder") {
      if (!pcSyncSupported) {
        setFormError(
          "Ce navigateur ne supporte pas l'enregistrement direct dans un dossier PC. Choisissez le navigateur (~2 Go) ou Google Drive."
        );
        return;
      }
      const existingPc =
        linkedPcFolder ?? (await getLinkedPcFolder(username.trim()));
      if (existingPc) {
        setLinkedPcFolder(existingPc);
      } else {
        const abortCtrl = new AbortController();
        storagePickerAbortRef.current = abortCtrl;
        setStoragePickerBusy("pc-folder");
        try {
          const info = await pickAndLinkPcFolder(
            username.trim(),
            abortCtrl.signal
          );
          if (!info) {
            setStorageHint(
              "Choisissez un dossier sur votre PC ou sélectionnez un autre mode de sauvegarde pour démarrer."
            );
            return;
          }
          setLinkedPcFolder(info);
        } catch (err) {
          setFormError(
            err instanceof Error
              ? err.message
              : "Impossible d'autoriser ce dossier."
          );
          return;
        } finally {
          if (storagePickerAbortRef.current === abortCtrl) {
            storagePickerAbortRef.current = null;
          }
          setStoragePickerBusy(null);
        }
      }
    } else if (selectedStorageMode === "google-drive") {
      if (!driveConfigured) {
        setFormError(
          "Google Drive n'est pas encore activé (clé OAuth en attente). Choisissez votre disque PC ou le navigateur."
        );
        return;
      }
      // Relit l'état frais dans localStorage pour ne JAMAIS redemander le compte si déjà connecté
      const freshDrive = loadGoogleDriveState();
      if (freshDrive && !freshDrive.needsReconnect) {
        setDriveState(freshDrive);
      } else {
        const abortCtrl = new AbortController();
        storagePickerAbortRef.current = abortCtrl;
        setStoragePickerBusy("google-drive");
        setStorageHint(
          "Choisissez votre compte Google dans la fenêtre qui vient de s'ouvrir..."
        );
        try {
          const res = await connectGoogleDrive("/", abortCtrl.signal);
          if (res.redirected) return;
          if (!res.ok || !res.connection) {
            if (!res.cancelled) {
              setFormError(
                res.error || "Connexion Google Drive requise pour ce mode."
              );
            }
            return;
          }
          setDriveState(res.connection);
        } finally {
          if (storagePickerAbortRef.current === abortCtrl) {
            storagePickerAbortRef.current = null;
          }
          setStoragePickerBusy(null);
        }
      }
    }

    saveStoredStorageChoice(selectedStorageMode);
    saveLaunchIntent({
      sessionName: sessionName.trim() || "Ma session Debian",
      credentials: {
        username: username.trim(),
        hostname: hostname.trim(),
        userPassword,
        rootPassword,
      },
      resumeSavedSession: false,
      storageMode: selectedStorageMode,
    });
    router.push("/terminal");
  };

  const handleResumeSession = () => {
    const target = savedSession ?? savedHome;
    if (!target) return;
    saveLaunchIntent({
      sessionName:
        savedSession?.sessionName ||
        savedHome?.sessionName ||
        sessionName.trim() ||
        "Ma session Debian",
      credentials: {
        username: target.username,
        hostname: target.hostname,
        userPassword,
        rootPassword,
      },
      resumeSavedSession: true,
      storageMode:
        savedSession?.storageMode ||
        savedHome?.storageMode ||
        loadStoredStorageChoice() ||
        selectedStorageMode,
    });
    router.push("/terminal");
  };

  const resolveSavedStorageSummary = (
    mode?: StoragePreferenceMode,
    label?: string,
    targetUser?: string
  ): { title: string; icon: "drive" | "pc" | "browser" } => {
    const effectiveMode = mode || loadStoredStorageChoice() || "browser";
    if (effectiveMode === "google-drive") {
      const mail = label || driveState?.email || "compte connecté";
      return { title: `Google Drive (${mail})`, icon: "drive" };
    }
    if (effectiveMode === "pc-folder") {
      const folder =
        label ||
        (linkedPcFolder
          ? `${linkedPcFolder.parentName}/${getWorkspaceFolderName(
              targetUser || DEFAULT_CREDENTIALS.username
            )}`
          : getWorkspaceFolderName(targetUser || DEFAULT_CREDENTIALS.username));
      return { title: `Disque PC (${folder})`, icon: "pc" };
    }
    return { title: "Navigateur (OPFS)", icon: "browser" };
  };

  const handleStartInlineRename = (currentTitle: string) => {
    setDraftSessionName(currentTitle);
    setEditingSessionName(true);
  };

  const handleSaveInlineRename = async () => {
    const cleaned = draftSessionName.trim().slice(0, 48) || "Ma session Debian";
    await opfsStorage.patchSavedSessionMetadata({ sessionName: cleaned });
    saveUserPreferences({ sessionName: cleaned });
    setSavedSession((prev) =>
      prev ? { ...prev, sessionName: cleaned } : prev
    );
    setSavedHome((prev) =>
      prev ? { ...prev, sessionName: cleaned } : prev
    );
    setSessionName(cleaned);
    setEditingSessionName(false);
    broadcastAppSync("session-saved");
  };

  const handleConfirmedDeleteSession = async (options: {
    deletePcFolder: boolean;
    deleteDriveBackup: boolean;
  }) => {
    const targetUser =
      savedSession?.username || savedHome?.username || username;
    if (options.deletePcFolder) {
      await deleteWorkspaceSubdirOnPc(targetUser);
      await unlinkPcFolder();
      setLinkedPcFolder(null);
    }
    if (options.deleteDriveBackup) {
      await deleteHomeArchiveFromDrive(targetUser);
      setDriveState(loadGoogleDriveState());
    }
    await Promise.all([
      opfsStorage.clearSavedSession(),
      opfsStorage.clearUserHomeArchive(),
    ]);
    clearStoredStorageChoice();
    saveUserPreferences({ sessionName: "" });
    setSavedSession(null);
    setSavedHome(null);
    setSessionName("");
    setEditingSessionName(false);
    setSelectedStorageMode("browser");
    setStorageHint(null);
    setConfirmDeleteOpen(false);
    broadcastAppSync("session-deleted");
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-primary)] text-[var(--text-primary)]">
      {/* Navigation principale */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-primary)]/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--accent-primary)] text-[var(--accent-contrast)] flex items-center justify-center shadow-sm">
              <Terminal className="w-5 h-5" />
            </div>
            <div>
              <span className="block text-base font-extrabold tracking-tight leading-tight">
                SIMPLE VM
              </span>
              <span className="block text-[11px] text-[var(--text-muted)] font-terminal">
                Debian Linux · v86 WASM
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Affiche uniquement le badge Hors-ligne en cas d'absence de réseau */}
            {!isOnline && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full bg-amber-500/10 text-amber-500 border border-amber-500/35">
                <WifiOff className="w-3.5 h-3.5" />
                Hors-ligne
              </span>
            )}

            {canInstallPwa && (
              <button
                type="button"
                onClick={() => void promptInstallPwa()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Installer PWA</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setFeedbackOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)] px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
              title="Envoyer un avis, une suggestion ou signaler un bug"
            >
              <MessageSquarePlus className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span className="hidden sm:inline">Avis</span>
            </button>

            <ThemeToggleButton />
          </div>
        </div>
      </header>

      {/* Hero + Formulaire direct côte à côte */}
      <main className="flex-1">
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-10 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* Colonne gauche : Présentation claire & fidélité Debian */}
          <div className="lg:col-span-6 space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold px-3 py-1 rounded-full bg-[var(--badge-bg)] text-[var(--badge-text)] border border-[var(--border-subtle)]">
                Open Source
              </span>
              <span className="text-xs font-semibold px-3 py-1 rounded-full bg-[var(--badge-bg)] text-[var(--badge-text)] border border-[var(--border-subtle)]">
                100% Navigateur
              </span>
              <span className="text-xs font-semibold px-3 py-1 rounded-full bg-[var(--badge-bg)] text-[var(--badge-text)] border border-[var(--border-subtle)]">
                Mode Avion (OPFS/PWA)
              </span>
              <span className="text-xs font-semibold px-3 py-1 rounded-full bg-[var(--badge-bg)] text-[var(--badge-text)] border border-[var(--border-subtle)]">
                Idéal TP Linux
              </span>
            </div>

            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.1]">
              Un <span className="text-[var(--accent-primary)]">vrai</span>{" "}
              système Debian, instantanément dans votre navigateur.
            </h1>

            <p className="text-base sm:text-lg text-[var(--text-secondary)] leading-relaxed">
              Oubliez les installations lourdes de VirtualBox : ouvrez un{" "}
              <strong>véritable système Linux Debian polyvalent</strong>{" "}
              directement dans votre navigateur. Commandes Linux,{" "}
              <strong>scripts Bash</strong>, administration système (
              <code>sudo</code>, <code>apt</code>, permissions), réseau &amp;{" "}
              <strong>SSH</strong>, outils de développement, gestionnaire de
              fichiers synchronisé en temps réel et sauvegarde hors-ligne OPFS —
              tout l&apos;univers Linux, à portée de clic.
            </p>

            {/* Aperçu visuel réaliste du prompt Debian */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[#0c0c0c] text-[#e5e5e5] p-4 font-terminal text-xs sm:text-sm shadow-lg space-y-1.5">
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-neutral-800 text-[11px] text-neutral-400">
                <span>mouhamed@AnUnKnow: ~</span>
                <span>ttyS0 · xterm-256color</span>
              </div>
              <p>
                <span className="text-[#8ae234] font-bold">
                  mouhamed@AnUnKnow
                </span>
                :<span className="text-[#729fcf] font-bold">~</span>$ uname -srm
              </p>
              <p className="text-neutral-300">Linux 6.1.0-debian i686</p>
              <p>
                <span className="text-[#8ae234] font-bold">
                  mouhamed@AnUnKnow
                </span>
                :<span className="text-[#729fcf] font-bold">~</span>$ chmod +x
                script.sh &amp;&amp; ./script.sh &amp;&amp; sudo apt update
              </p>
              <p className="text-neutral-300">
                Bienvenue sur SIMPLE VM — Tout l&apos;univers Debian Linux !{" "}
                <span className="inline-block w-2 h-3.5 bg-neutral-200 align-middle animate-pulse" />
              </p>
            </div>

            {/* 3 points forts clés */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4">
                <Cpu className="w-5 h-5 text-[var(--accent-primary)] mb-2" />
                <h2 className="text-sm font-bold">Tout Linux Debian</h2>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  Commandes Linux, scripts <code>Bash</code>, <code>sudo</code>,{" "}
                  <code>nano</code>, dev &amp; gestionnaire de fichiers
                  synchronisé.
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4">
                <HardDrive className="w-5 h-5 text-[var(--accent-primary)] mb-2" />
                <h2 className="text-sm font-bold">100% Hors-ligne &amp; PWA</h2>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  Cache OPFS persistant + application installable et épinglable
                  sur PC et téléphone.
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4">
                <Wifi className="w-5 h-5 text-[var(--accent-primary)] mb-2" />
                <h2 className="text-sm font-bold">Paquets &amp; Réseau</h2>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  Accès réseau natif (<code>apt</code>, <code>ssh</code>,{" "}
                  <code>curl</code>, <code>git</code>) via relais WebSocket.
                </p>
              </div>
            </div>
          </div>

          {/* Colonne droite : Reprise OPFS + Formulaire direct de lancement */}
          <div className="lg:col-span-6 space-y-5">
            {/* Carte de reprise en un clic si une session existe dans OPFS */}
            {!checkingSession && savedSession && (() => {
              const displayTitle =
                savedSession.sessionName ||
                savedHome?.sessionName ||
                "Ma session Debian";
              const storageInfo = resolveSavedStorageSummary(
                savedSession.storageMode || savedHome?.storageMode,
                savedSession.storageLabel || savedHome?.storageLabel,
                savedSession.username
              );
              const totalSizeBytes =
                (savedSession.stateSizeBytes || 0) + (savedHome?.sizeBytes || 0);
              return (
                <div className="rounded-2xl border-2 border-[var(--accent-primary)] bg-[var(--bg-secondary)] p-5 shadow-md space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] flex items-center justify-center shrink-0">
                        <History className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {editingSessionName ? (
                            <div className="flex items-center gap-1.5 flex-1 min-w-[180px]">
                              <input
                                type="text"
                                autoFocus
                                maxLength={48}
                                value={draftSessionName}
                                onChange={(e) =>
                                  setDraftSessionName(e.target.value)
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    void handleSaveInlineRename();
                                  } else if (e.key === "Escape") {
                                    setEditingSessionName(false);
                                  }
                                }}
                                placeholder="Nom de la session"
                                aria-label="Nouveau nom de la session"
                                className="w-full max-w-[220px] rounded-lg border border-[var(--accent-primary)] bg-[var(--bg-primary)] px-2.5 py-1 text-sm font-bold focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveInlineRename()}
                                className="p-1.5 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
                                title="Enregistrer le nom"
                                aria-label="Enregistrer le nom de la session"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSessionName(false)}
                                className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                title="Annuler"
                                aria-label="Annuler le renommage"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <h2 className="text-base font-extrabold tracking-tight truncate">
                                {displayTitle}
                              </h2>
                              <button
                                type="button"
                                onClick={() =>
                                  handleStartInlineRename(displayTitle)
                                }
                                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--accent-primary)] hover:bg-[var(--accent-primary)]/10 transition-colors cursor-pointer"
                                title="Renommer cette session"
                                aria-label="Renommer cette session"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <span className="text-[11px] font-terminal font-semibold px-2 py-0.5 rounded-md bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                            {savedSession.username}@{savedSession.hostname}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                          <span className="inline-flex items-center gap-1 font-medium">
                            {storageInfo.icon === "drive" ? (
                              <GoogleDriveIcon className="w-3.5 h-3.5 shrink-0" />
                            ) : storageInfo.icon === "pc" ? (
                              <FolderCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            ) : (
                              <HardDrive className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                            )}
                            <span className="truncate">{storageInfo.title}</span>
                          </span>
                          <span className="font-terminal text-[var(--text-muted)]">
                            {savedHome && savedHome.sizeBytes > 0
                              ? `Fichiers : ${formatBytesSmart(savedHome.sizeBytes)} · Total : ${formatBytesSmart(totalSizeBytes)}`
                              : `Taille : ${formatBytesSmart(totalSizeBytes)}`}
                          </span>
                        </div>

                        <p className="text-[11px] text-[var(--text-muted)]">
                          Dernière sauvegarde le{" "}
                          {formatDateFR(savedSession.updatedAt)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOpen(true)}
                      className="p-2 rounded-lg text-[var(--text-muted)] hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer shrink-0"
                      title="Supprimer définitivement cette session (confirmation requise)"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleResumeSession}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] px-4 py-3 text-sm font-bold shadow-sm transition-colors cursor-pointer"
                  >
                    <Terminal className="w-4 h-4" />
                    Reprendre « {displayTitle} » en un clic
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              );
            })()}

            {/* Carte de restauration /home après une mise à jour Debian (fichiers + historique préservés) */}
            {!checkingSession && !savedSession && savedHome && (() => {
              const displayTitle =
                savedHome.sessionName || "Ma session Debian";
              const storageInfo = resolveSavedStorageSummary(
                savedHome.storageMode,
                savedHome.storageLabel,
                savedHome.username
              );
              return (
                <div className="rounded-2xl border-2 border-emerald-500/70 bg-[var(--bg-secondary)] p-5 shadow-md space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                        <HardDrive className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {editingSessionName ? (
                            <div className="flex items-center gap-1.5 flex-1 min-w-[180px]">
                              <input
                                type="text"
                                autoFocus
                                maxLength={48}
                                value={draftSessionName}
                                onChange={(e) =>
                                  setDraftSessionName(e.target.value)
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    void handleSaveInlineRename();
                                  } else if (e.key === "Escape") {
                                    setEditingSessionName(false);
                                  }
                                }}
                                placeholder="Nom de la session"
                                aria-label="Nouveau nom de la session"
                                className="w-full max-w-[220px] rounded-lg border border-emerald-500 bg-[var(--bg-primary)] px-2.5 py-1 text-sm font-bold focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveInlineRename()}
                                className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 transition-colors cursor-pointer"
                                title="Enregistrer le nom"
                                aria-label="Enregistrer le nom de la session"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSessionName(false)}
                                className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                                title="Annuler"
                                aria-label="Annuler le renommage"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <h2 className="text-base font-extrabold tracking-tight truncate">
                                {displayTitle}
                              </h2>
                              <button
                                type="button"
                                onClick={() =>
                                  handleStartInlineRename(displayTitle)
                                }
                                className="p-1 rounded-md text-[var(--text-muted)] hover:text-emerald-500 hover:bg-emerald-500/10 transition-colors cursor-pointer"
                                title="Renommer cette session"
                                aria-label="Renommer cette session"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <span className="text-[11px] font-terminal font-semibold px-2 py-0.5 rounded-md bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                            {savedHome.username}@{savedHome.hostname}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                          <span className="inline-flex items-center gap-1 font-medium">
                            {storageInfo.icon === "drive" ? (
                              <GoogleDriveIcon className="w-3.5 h-3.5 shrink-0" />
                            ) : storageInfo.icon === "pc" ? (
                              <FolderCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            ) : (
                              <HardDrive className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            )}
                            {storageInfo.title}
                          </span>
                          <span className="font-terminal text-[var(--text-muted)]">
                            Fichiers : {formatBytesSmart(savedHome.sizeBytes)}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Archive /home du {formatDateFR(savedHome.updatedAt)} —
                          restaurée automatiquement au démarrage.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOpen(true)}
                      className="p-2 rounded-lg text-[var(--text-muted)] hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer shrink-0"
                      title="Supprimer définitivement vos fichiers sauvegardés (confirmation requise)"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleResumeSession}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-3 text-sm font-bold shadow-sm transition-colors cursor-pointer"
                  >
                    <Terminal className="w-4 h-4" />
                    Démarrer « {displayTitle} » et restaurer mes fichiers
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              );
            })()}

            {/* Formulaire direct : Créer / Lancer une machine Debian */}
            <form
              onSubmit={(e) => void handleLaunchFresh(e)}
              className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 sm:p-7 shadow-xl space-y-5"
            >
              <div className="space-y-1">
                <h2 className="text-xl font-extrabold tracking-tight">
                  {savedSession
                    ? "Ou démarrer une nouvelle machine"
                    : "Configurer votre machine Debian"}
                </h2>
                <p className="text-xs sm:text-sm text-[var(--text-muted)]">
                  Ces identifiants sont injectés localement dans{" "}
                  <code>/etc/passwd</code>, <code>/etc/shadow</code> et{" "}
                  <code>/etc/hostname</code> au démarrage — rien ne quitte votre
                  navigateur.
                </p>
              </div>

              {formError && (
                <div className="rounded-lg border border-red-500/50 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-500">
                  {formError}
                </div>
              )}

              {/* Nom personnalisé de la session (ex. TP Linux, Projet Bash...) */}
              <label className="block space-y-1.5">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                  <Tag className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  Nom de la session{" "}
                  <span className="font-normal text-[var(--text-muted)]">
                    (ex. TP Linux, Cours Réseau, Projet Bash)
                  </span>
                </span>
                <input
                  type="text"
                  maxLength={48}
                  value={sessionName}
                  onChange={(e) => setSessionName(e.target.value)}
                  placeholder="TP Linux"
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                    <User className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    Nom d&apos;utilisateur
                  </span>
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="etudiant"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3.5 py-2.5 text-sm font-terminal focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                    <Server className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    Nom de la machine (hostname)
                  </span>
                  <input
                    type="text"
                    required
                    value={hostname}
                    onChange={(e) => setHostname(e.target.value)}
                    placeholder="debian-lab"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3.5 py-2.5 text-sm font-terminal focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                    <KeyRound className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    Mot de passe utilisateur
                    {!userPwdEditedRef.current && userPassword === "debian" && (
                      <span className="font-normal text-[10px] text-[var(--text-muted)]">
                        (par défaut)
                      </span>
                    )}
                  </span>
                  <div className="relative">
                    <input
                      type={showUserPwd ? "text" : "password"}
                      required
                      autoComplete="new-password"
                      value={userPassword}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        if (!userPwdEditedRef.current) {
                          userPwdEditedRef.current = true;
                          if (!userPwdManualToggleRef.current) {
                            setShowUserPwd(false);
                          }
                        }
                        setUserPassword(nextVal);
                      }}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] pl-3.5 pr-10 py-2.5 text-sm font-terminal focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        userPwdManualToggleRef.current = true;
                        setShowUserPwd((v) => !v);
                      }}
                      className="absolute inset-y-0 right-2.5 flex items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      aria-label="Afficher ou masquer le mot de passe utilisateur"
                    >
                      {showUserPwd ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </label>

                <label className="block space-y-1.5">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                    <Lock className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    Mot de passe <code className="font-bold">root</code>
                    {!rootPwdEditedRef.current && rootPassword === "root" && (
                      <span className="font-normal text-[10px] text-[var(--text-muted)]">
                        (par défaut)
                      </span>
                    )}
                  </span>
                  <div className="relative">
                    <input
                      type={showRootPwd ? "text" : "password"}
                      required
                      autoComplete="new-password"
                      value={rootPassword}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        if (!rootPwdEditedRef.current) {
                          rootPwdEditedRef.current = true;
                          if (!rootPwdManualToggleRef.current) {
                            setShowRootPwd(false);
                          }
                        }
                        setRootPassword(nextVal);
                      }}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] pl-3.5 pr-10 py-2.5 text-sm font-terminal focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        rootPwdManualToggleRef.current = true;
                        setShowRootPwd((v) => !v);
                      }}
                      className="absolute inset-y-0 right-2.5 flex items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      aria-label="Afficher ou masquer le mot de passe root"
                    >
                      {showRootPwd ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </label>
              </div>

              {/* Choix explicite du stockage à chaque création de nouvelle session */}
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                    <HardDrive className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    Où enregistrer automatiquement cette session ?
                  </span>
                  {selectedStorageMode === "google-drive" &&
                    driveConfigured &&
                    driveState &&
                    !driveState.needsReconnect && (
                      <button
                        type="button"
                        onClick={() => void handleSwitchDriveAccountForForm()}
                        disabled={storagePickerBusy !== null}
                        className="text-[11px] font-semibold text-sky-500 hover:underline cursor-pointer"
                      >
                        Changer de compte
                      </button>
                    )}
                  {selectedStorageMode === "pc-folder" && linkedPcFolder && (
                    <button
                      type="button"
                      onClick={() => void handleRepickPcFolderForForm()}
                      disabled={storagePickerBusy !== null}
                      className="text-[11px] font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                    >
                      Changer de dossier
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {/* 1. Google Drive */}
                  <button
                    type="button"
                    disabled={storagePickerBusy !== null}
                    onClick={() => void handleSelectStorageOption("google-drive")}
                    title={
                      driveState && !driveState.needsReconnect && driveState.email
                        ? `Google Drive : ${driveState.email}`
                        : undefined
                    }
                    className={`min-w-0 overflow-hidden rounded-xl border p-2.5 text-left transition-all cursor-pointer space-y-1 ${
                      selectedStorageMode === "google-drive"
                        ? "border-sky-500 bg-sky-500/10 ring-1 ring-sky-500/40"
                        : driveConfigured
                          ? "border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-sky-500/50"
                          : "border-[var(--border-subtle)] bg-[var(--bg-primary)]/60 opacity-75 hover:opacity-100"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)] truncate">
                        {storagePickerBusy === "google-drive" ? (
                          <Loader2 className="w-3.5 h-3.5 text-sky-500 animate-spin shrink-0" />
                        ) : (
                          <GoogleDriveIcon className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">Google Drive</span>
                      </span>
                      {selectedStorageMode === "google-drive" && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                      )}
                    </div>
                    <p className="text-[10px] leading-snug text-[var(--text-muted)] truncate">
                      {!driveConfigured
                        ? "En attente clé OAuth Google"
                        : driveState && !driveState.needsReconnect
                          ? driveState.email || "Connecté · PC & Mobile"
                          : !pcSyncSupported
                            ? "Recommandé · PC & Mobile"
                            : "Cloud · PC & Mobile"}
                    </p>
                  </button>

                  {/* 2. Disque PC */}
                  <button
                    type="button"
                    disabled={storagePickerBusy !== null}
                    onClick={() => void handleSelectStorageOption("pc-folder")}
                    className={`min-w-0 overflow-hidden rounded-xl border p-2.5 text-left transition-all cursor-pointer space-y-1 ${
                      selectedStorageMode === "pc-folder"
                        ? "border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/40"
                        : pcSyncSupported
                          ? "border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-emerald-500/50"
                          : "border-[var(--border-subtle)] bg-[var(--bg-primary)]/60 opacity-75 hover:opacity-100"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)] truncate">
                        {storagePickerBusy === "pc-folder" ? (
                          <Loader2 className="w-3.5 h-3.5 text-emerald-500 animate-spin shrink-0" />
                        ) : linkedPcFolder ? (
                          <FolderCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        ) : (
                          <FolderPlus className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        )}
                        <span className="truncate">Disque PC</span>
                      </span>
                      {selectedStorageMode === "pc-folder" && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      )}
                    </div>
                    <p className="text-[10px] leading-snug text-[var(--text-muted)] truncate">
                      {!pcSyncSupported
                        ? pcBlockInfo?.shortLabel || "Chrome / Edge PC"
                        : storagePickerBusy === "pc-folder"
                          ? "En attente du dossier..."
                          : linkedPcFolder
                            ? `${linkedPcFolder.parentName}/${getWorkspaceFolderName(
                                username || DEFAULT_CREDENTIALS.username
                              )}`
                            : `Dossier ${getWorkspaceFolderName(
                                username || DEFAULT_CREDENTIALS.username
                              )}`}
                    </p>
                  </button>

                  {/* 3. Navigateur (~2 Go) */}
                  <button
                    type="button"
                    disabled={storagePickerBusy !== null}
                    onClick={() => void handleSelectStorageOption("browser")}
                    className={`min-w-0 overflow-hidden rounded-xl border p-2.5 text-left transition-all cursor-pointer space-y-1 ${
                      selectedStorageMode === "browser"
                        ? "border-[var(--accent-primary)] bg-[var(--accent-primary)]/10 ring-1 ring-[var(--accent-primary)]/40"
                        : "border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)] truncate">
                        <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                        <span className="truncate">Navigateur</span>
                      </span>
                      {selectedStorageMode === "browser" && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                      )}
                    </div>
                    <p className="text-[10px] leading-snug text-[var(--text-muted)] truncate">
                      ~2 Go · Sans config
                    </p>
                  </button>
                </div>

                {showPcBlockTip && pcBlockInfo && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-3">
                    <PcFolderBrowserTip
                      info={pcBlockInfo}
                      compact
                      driveAvailable={driveConfigured}
                      onUseDrive={() => {
                        setShowPcBlockTip(false);
                        void handleSelectStorageOption("google-drive");
                      }}
                    />
                  </div>
                )}

                {storageHint && (
                  <div className="flex items-start justify-between gap-2 text-[11px] leading-relaxed text-[var(--text-secondary)] bg-[var(--bg-secondary)] border border-[var(--border-subtle)] rounded-lg px-3 py-2">
                    <span>{storageHint}</span>
                    {storagePickerBusy !== null && (
                      <button
                        type="button"
                        onClick={cancelStoragePicker}
                        className="shrink-0 font-bold text-red-500 hover:underline cursor-pointer"
                      >
                        Annuler
                      </button>
                    )}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={storagePickerBusy !== null}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-60 text-[var(--accent-contrast)] px-5 py-3.5 text-sm font-bold shadow-md transition-colors cursor-pointer"
              >
                <Terminal className="w-4 h-4" />
                Lancer le Terminal
                <ArrowRight className="w-4 h-4" />
              </button>

              {selectedStorageMode === "google-drive" &&
                driveState &&
                !driveState.needsReconnect && (
                  <p className="flex items-center gap-1.5 text-[11px] font-medium text-sky-500 bg-sky-500/10 border border-sky-500/30 rounded-lg px-3 py-2">
                    <GoogleDriveIcon className="w-3.5 h-3.5 shrink-0" />
                    Google Drive actif ({driveState.email || "compte vérifié"}) —
                    sauvegarde et restauration automatiques sur votre Drive.
                  </p>
                )}

              {selectedStorageMode === "pc-folder" && linkedPcFolder && (
                <p className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-500 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2">
                  <FolderCheck className="w-3.5 h-3.5 shrink-0" />
                  Disque PC actif ({linkedPcFolder.parentName}/
                  {getWorkspaceFolderName(username || DEFAULT_CREDENTIALS.username)}) —
                  sauvegarde automatique sur votre ordinateur uniquement.
                </p>
              )}

              <p className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                Calcul 100% client (zéro compte, zéro base de données, zéro
                télémétrie).
              </p>
            </form>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-7 text-xs text-[var(--text-muted)] space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start md:items-center">
            <div className="md:col-span-5 space-y-1 text-center md:text-left">
              <div className="inline-flex items-center justify-center md:justify-start gap-2 text-sm font-extrabold text-[var(--text-primary)] tracking-tight">
                <Terminal className="w-4 h-4 text-[var(--accent-primary)]" />
                SIMPLE VM
                <span className="text-[10px] font-terminal font-semibold px-2 py-0.5 rounded-full bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
                  Open Source
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Propulsé par v86 WebAssembly &amp; Debian Linux ·{" "}
                <span className="font-terminal">simple-vm.vercel.app</span>
              </p>
            </div>

            <nav
              aria-label="Liens de pied de page"
              className="md:col-span-7 flex flex-wrap items-center justify-center md:justify-end gap-2 sm:gap-3"
            >
              <Link
                href="/privacy"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[var(--border-strong)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              >
                <FileText className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                Règles de confidentialité
              </Link>

              <button
                type="button"
                onClick={() => setFeedbackOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[var(--border-strong)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <MessageSquarePlus className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                Avis &amp; Bugs
              </button>

              <a
                href="https://mouhamedfall.vercel.app/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-primary)]/30 bg-[var(--accent-primary)]/10 hover:bg-[var(--accent-primary)]/15 px-3 py-1.5 text-[11px] font-semibold text-[var(--accent-primary)] transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                Portfolio · mouhamedfall.vercel.app
              </a>
            </nav>
          </div>

          <p className="pt-4 border-t border-[var(--border-subtle)]/70 text-center md:text-left text-[var(--text-secondary)] leading-relaxed">
            Pensé rigoureusement et conçu par{" "}
            <a
              href="https://mouhamedfall.vercel.app/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--text-primary)] font-semibold hover:text-[var(--accent-primary)] hover:underline transition-colors"
            >
              Mouhamed FALL
            </a>
            , jeune étudiant en deuxième année d&apos;informatique à
            l&apos;École Supérieure Polytechnique de Dakar (ESP), en 2026, dans
            une volonté première d&apos;aider les étudiants — partagez-le autour
            de vous à ceux qui en auront besoin.
          </p>
        </div>
      </footer>

      <FeedbackModal
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        defaultAuthor={username !== DEFAULT_CREDENTIALS.username ? username : ""}
        pagePath="/"
      />

      <StorageUpdateModal
        username={savedSession?.username || savedHome?.username || username}
        returnPath="/"
        enabled={!checkingSession && Boolean(savedSession || savedHome)}
        alreadyLinkedFolder={linkedPcFolder}
        alreadyConnectedDrive={driveState}
        onLinkedFolder={(info) => {
          setLinkedPcFolder(info);
          setSelectedStorageMode("pc-folder");
        }}
        onConnectedDrive={(conn) => {
          setDriveState(conn);
          setSelectedStorageMode("google-drive");
        }}
      />

      <ConfirmDeleteSessionModal
        open={confirmDeleteOpen}
        title="Supprimer définitivement votre session ?"
        description={`Cette action effacera la session ${
          savedSession?.username || savedHome?.username || username
        }@${
          savedSession?.hostname || savedHome?.hostname || hostname
        } ainsi que tous les fichiers et l'historique Bash enregistrés. Cette opération est irréversible.`}
        confirmKeyword={
          savedSession?.username || savedHome?.username || username
        }
        pcWorkspaceFolderName={
          linkedPcFolder ? linkedPcFolder.workspaceFolderName : null
        }
        driveConnectedEmail={
          driveState && !driveState.needsReconnect ? driveState.email : null
        }
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={handleConfirmedDeleteSession}
      />
    </div>
  );
}
