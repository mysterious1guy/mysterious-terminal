"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Download,
  FolderCheck,
  FolderOpen,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Moon,
  Pencil,
  Power,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sun,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { getVMRuntimeConfig } from "@/lib/config";
import {
  CURRENT_SESSION_VERSION,
  isQuotaExceededError,
  opfsStorage,
} from "@/lib/storage/opfs-storage";
import {
  connectGoogleDrive,
  deleteHomeArchiveFromDrive,
  disconnectGoogleDrive,
  downloadHomeArchiveFromDrive,
  getGoogleDriveQuota,
  isGoogleDriveConfigured,
  loadGoogleDriveState,
  subscribeGoogleDriveAuthUpdates,
  uploadHomeArchiveToDrive,
  type DriveQuotaInfo,
  type GoogleDriveConnectionState,
} from "@/lib/storage/google-drive-sync";
import {
  deleteWorkspaceSubdirOnPc,
  ensurePcFolderPermission,
  getLinkedPcFolder,
  getWorkspaceFolderName,
  getWorkspaceSubdirHandle,
  gunzipArrayBuffer,
  isPcFolderSyncSupported,
  packPcFolderToTar,
  pickAndLinkPcFolder,
  unlinkPcFolder,
  writeTarToPcFolder,
  type LinkedPcFolderInfo,
} from "@/lib/storage/pc-folder-sync";
import {
  broadcastAppSync,
  subscribeAppSync,
} from "@/lib/storage/tab-sync";
import { V86DebianController } from "@/lib/vm/v86-controller";
import {
  clearStoredStorageChoice,
  loadLaunchIntent,
  loadStoredStorageChoice,
  saveLaunchIntent,
  saveStoredStorageChoice,
  saveUserPreferences,
} from "@/lib/vm/session-intent";
import { FeedbackModal } from "@/components/feedback/FeedbackModal";
import { StorageFullModal } from "@/components/storage/StorageFullModal";
import { StorageUpdateModal } from "@/components/storage/StorageUpdateModal";
import { usePwa } from "@/components/pwa/PwaContext";
import { broadcastVmPresenceContext } from "@/components/telemetry/LivePresenceTracker";
import { useTheme } from "@/components/theme/ThemeContext";
import { ThemeToggleButton } from "@/components/theme/ThemeToggleButton";
import { SettingsDrawer } from "@/components/settings/SettingsDrawer";
import type {
  AssetDownloadProgress,
  HotUpdateResult,
  NetworkRelayType,
  StorageAlertState,
  StoragePreferenceMode,
  TerminalGeometry,
  VMBootMedia,
  VMLifecycleStatus,
} from "@/types/vm";
import {
  DebianTerminalView,
  type DebianTerminalViewHandle,
} from "./DebianTerminalView";
import { DesktopWindow } from "@/components/desktop/DesktopWindow";
import { DebianFileManager } from "@/components/desktop/DebianFileManager";
import {
  DockFilesIcon,
  DockSettingsIcon,
  DockTerminalIcon,
} from "@/components/desktop/DesktopIcons";

const AUTO_SAVE_INTERVAL_MS = 60_000; // Sauvegarde automatique toutes les 60 secondes
const INITIAL_AUTO_SAVE_DELAY_MS = 4_000; // 1ʳᵉ sauvegarde auto rapide 4s après le démarrage

function formatClockTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("fr-FR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function TerminalWorkspaceClient() {
  const router = useRouter();
  const runtimeConfig = useMemo(() => getVMRuntimeConfig(), []);
  const initialIntent = useMemo(() => loadLaunchIntent(), []);
  const { theme, keepDebianClassicBg } = useTheme();
  const {
    isOnline,
    canInstallPwa,
    promptInstallPwa,
    refreshOfflineReadiness,
    registerBeforeReloadHook,
  } = usePwa();

  const controllerRef = useRef<V86DebianController | null>(null);
  const terminalHandleRef = useRef<DebianTerminalViewHandle | null>(null);
  const bootMediaRef = useRef<VMBootMedia | null>(null);
  const cachedInitStateRef = useRef<{ url: string; buffer: ArrayBuffer } | null>(
    null
  );
  const cleanBootStateRef = useRef<ArrayBuffer | null>(null);
  const didInitialAutoSaveRef = useRef(false);
  const didInitialPcRestoreRef = useRef(false);
  const pendingPcSyncRef = useRef<LinkedPcFolderInfo | null>(null);
  const pendingDriveSyncRef = useRef<GoogleDriveConnectionState | null>(null);
  const pcSyncInFlightRef = useRef(false);
  const inFlightSavePromiseRef = useRef<Promise<void> | null>(null);
  const isReturningHomeRef = useRef(false);

  const [sessionName, setSessionName] = useState<string>(
    () => initialIntent.sessionName?.trim() || "Ma session Debian"
  );
  const [editingTopSessionName, setEditingTopSessionName] = useState(false);
  const [draftTopSessionName, setDraftTopSessionName] = useState("");
  const [credentials, setCredentials] = useState(initialIntent.credentials);
  const [status, setStatus] = useState<VMLifecycleStatus>("idle");
  const [statusDetail, setStatusDetail] = useState(
    "Préparation du moteur WebAssembly v86..."
  );
  const [bootLogs, setBootLogs] = useState("");
  const [downloadProgress, setDownloadProgress] =
    useState<AssetDownloadProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [relayUrl, setRelayUrl] = useState(
    initialIntent.customRelayUrl || runtimeConfig.networkRelayUrl
  );
  const [relayType, setRelayType] = useState<NetworkRelayType>(
    initialIntent.customRelayType || runtimeConfig.networkRelayType
  );
  const [isCrossOriginIsolated, setIsCrossOriginIsolated] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [isSavingSession, setIsSavingSession] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [pcSyncSupported, setPcSyncSupported] = useState(false);
  const [linkedPcFolder, setLinkedPcFolder] = useState<LinkedPcFolderInfo | null>(
    null
  );
  const [pcSyncBusy, setPcSyncBusy] = useState(false);
  const [pcSyncFeedback, setPcSyncFeedback] = useState<string | null>(null);
  const [driveConfigured, setDriveConfigured] = useState(false);
  const [driveState, setDriveState] =
    useState<GoogleDriveConnectionState | null>(null);
  const [driveQuota, setDriveQuota] = useState<DriveQuotaInfo | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveFeedback, setDriveFeedback] = useState<string | null>(null);
  const [storageAlert, setStorageAlert] = useState<StorageAlertState | null>(
    null
  );
  const [storageWriteLocked, setStorageWriteLocked] = useState(false);
  const [storageFullModalOpen, setStorageFullModalOpen] = useState(false);
  const [isShuttingDown, setIsShuttingDown] = useState(false);
  const [otherTabActive, setOtherTabActive] = useState(false);
  const [activeStorageMode, setActiveStorageMode] =
    useState<StoragePreferenceMode>(
      () => initialIntent.storageMode ?? loadStoredStorageChoice() ?? "browser"
    );
  const activeStorageModeRef = useRef<StoragePreferenceMode>(activeStorageMode);
  useEffect(() => {
    activeStorageModeRef.current = activeStorageMode;
  }, [activeStorageMode]);
  const [browserUsageBytes, setBrowserUsageBytes] = useState(0);
  const [browserQuotaBytes, setBrowserQuotaBytes] = useState(0);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  const [isVirtualKeyboardOpen, setIsVirtualKeyboardOpen] = useState(false);

  const refreshStorageQuotas = useCallback(async () => {
    try {
      const report = await opfsStorage.getStorageUsageReport();
      setBrowserUsageBytes(report.usageBytes);
      setBrowserQuotaBytes(report.quotaBytes);
      if (report.quotaBytes > 0) {
        const pct = Math.round((report.usageBytes / report.quotaBytes) * 100);
        if (pct >= 90) {
          setStorageAlert((prev) =>
            prev?.level === "error"
              ? prev
              : {
                  level: "warning",
                  code: "BROWSER_NEAR_FULL",
                  title: `Stockage navigateur presque plein (${pct}%)`,
                  message:
                    "Basculez vers un dossier sur votre PC ou Google Drive dans Paramètres pour éviter toute limite d'espace.",
                }
          );
        }
      }
    } catch {
      // Ignore quota estimation errors
    }

    const currentDrive = loadGoogleDriveState();
    if (currentDrive && !currentDrive.needsReconnect) {
      const q = await getGoogleDriveQuota();
      if (q) {
        setDriveQuota(q);
        if (q.percentUsed !== null && q.percentUsed >= 98) {
          setStorageAlert({
            level: "error",
            code: "DRIVE_FULL",
            title: "Google Drive saturé",
            message:
              "Votre espace Google Drive est presque entièrement plein. Libérez de l'espace ou basculez vers votre disque PC / navigateur.",
          });
        }
      }
    }
  }, []);

  // Détecte le support PC Folder + Google Drive et recharge les liaisons enregistrées
  useEffect(() => {
    const supported = isPcFolderSyncSupported();
    setPcSyncSupported(supported);
    if (supported) {
      void getLinkedPcFolder(credentials.username).then((info) => {
        if (info) setLinkedPcFolder(info);
      });
    }
    setDriveConfigured(isGoogleDriveConfigured());
    setDriveState(loadGoogleDriveState());
    void refreshStorageQuotas();

    const unsubDrive = subscribeGoogleDriveAuthUpdates((conn) => {
      setDriveState(conn);
      setDriveQuota(null);
      if (conn && !conn.needsReconnect) {
        if (activeStorageModeRef.current === "google-drive") {
          void opfsStorage.patchSavedSessionMetadata({
            storageMode: "google-drive",
            storageLabel: conn.email || "Google Drive",
          });
        }
        void refreshStorageQuotas();
      }
    });
    return () => {
      unsubDrive();
    };
  }, [credentials.username, refreshStorageQuotas]);

  // Rafraîchit les quotas quand on ouvre le tiroir Paramètres
  useEffect(() => {
    if (settingsOpen) {
      void refreshStorageQuotas();
    }
  }, [refreshStorageQuotas, settingsOpen]);

  // Synchronisation temps réel entre onglets sur le même appareil + détection d'un 2ᵉ onglet VM ouvert
  useEffect(() => {
    broadcastAppSync("vm-tab-ping");
    const unsub = subscribeAppSync((msg) => {
      if (msg.type === "vm-tab-ping") {
        setOtherTabActive(true);
        broadcastAppSync("vm-tab-pong");
      } else if (msg.type === "vm-tab-pong") {
        setOtherTabActive(true);
      } else if (msg.type === "storage-changed") {
        const nextMode = loadStoredStorageChoice();
        if (nextMode) setActiveStorageMode(nextMode);
        setDriveState(loadGoogleDriveState());
        void getLinkedPcFolder(credentials.username).then((info) => {
          setLinkedPcFolder(info);
        });
      }
    });
    return unsub;
  }, [credentials.username]);

  // Synchronise automatiquement vers Google Drive dès que la connexion Internet revient
  // UNIQUEMENT si l'utilisateur a choisi le mode Google Drive
  useEffect(() => {
    const onBackOnline = async () => {
      if (activeStorageModeRef.current !== "google-drive") return;
      const currentDrive = loadGoogleDriveState();
      if (!currentDrive || currentDrive.needsReconnect) return;
      const savedHome = await opfsStorage.loadUserHomeArchive();
      if (savedHome?.buffer) {
        const res = await uploadHomeArchiveToDrive(
          credentials.username,
          savedHome.buffer
        );
        if (res.ok) {
          setDriveState(loadGoogleDriveState());
        }
      }
    };
    window.addEventListener("online", onBackOnline);
    return () => window.removeEventListener("online", onBackOnline);
  }, [credentials.username]);

  // Adaptation temps réel au viewport mobile & au clavier virtuel (iOS/Android visualViewport)
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    const handleViewportUpdate = () => {
      const nextHeight = Math.round(vv.height);
      const isNarrow = window.innerWidth < 768;
      const keyboardVisible = isNarrow && vv.height < window.innerHeight * 0.78;
      setViewportHeight(isNarrow ? nextHeight : null);
      setIsVirtualKeyboardOpen(keyboardVisible);

      if (keyboardVisible) {
        window.scrollTo(0, 0);
      }
      window.setTimeout(() => {
        terminalHandleRef.current?.fit();
      }, 60);
    };

    handleViewportUpdate();
    vv.addEventListener("resize", handleViewportUpdate);
    vv.addEventListener("scroll", handleViewportUpdate);
    window.addEventListener("resize", handleViewportUpdate);

    return () => {
      vv.removeEventListener("resize", handleViewportUpdate);
      vv.removeEventListener("scroll", handleViewportUpdate);
      window.removeEventListener("resize", handleViewportUpdate);
    };
  }, []);

  const flashFeedback = useCallback((msg: string) => {
    setActionFeedback(msg);
    window.setTimeout(() => {
      setActionFeedback((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  // État du bureau graphique : la fenêtre Terminal reste fermée à l'arrivée sur le bureau
  // jusqu'au clic sur l'icône Terminal dans le Dock (la VM est déjà prête en arrière-plan).
  const [terminalWin, setTerminalWin] = useState({
    open: false,
    minimized: false,
    maximized: false,
  });
  const [filesWin, setFilesWin] = useState({
    open: false,
    minimized: false,
    maximized: false,
  });
  const [focusedApp, setFocusedApp] = useState<"terminal" | "files">("terminal");
  const [terminalFontSize, setTerminalFontSize] = useState(14);
  const [terminalThemeMode, setTerminalThemeMode] = useState<"dark" | "light">(() => {
    if (typeof window !== "undefined") {
      try {
        const stored = window.localStorage.getItem("mt_terminal_theme_mode");
        if (stored === "light" || stored === "dark") return stored;
      } catch {
        // Ignore storage errors
      }
    }
    return "dark";
  });

  const handleToggleTerminalTheme = useCallback(() => {
    setTerminalThemeMode((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem("mt_terminal_theme_mode", next);
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);
  const [filesCurrentPath, setFilesCurrentPath] = useState(
    `/home/${initialIntent.credentials.username}`
  );
  const [filesRefreshToken, setFilesRefreshToken] = useState(0);
  const fsSyncTimerRef = useRef<number | null>(null);
  const filesVisibleRef = useRef(false);

  useEffect(() => {
    filesVisibleRef.current = filesWin.open && !filesWin.minimized;
  }, [filesWin.minimized, filesWin.open]);

  const handleZoomStep = useCallback((delta: number | "reset") => {
    setTerminalFontSize((prev) => {
      if (delta === "reset") return 14;
      return Math.max(10, Math.min(24, prev + delta));
    });
  }, []);

  const triggerFilesRefresh = useCallback(() => {
    setFilesRefreshToken((n) => n + 1);
  }, []);

  const focusTerminalWindow = useCallback(() => {
    setTerminalWin((prev) => ({ ...prev, open: true, minimized: false }));
    setFocusedApp("terminal");
    window.setTimeout(() => {
      terminalHandleRef.current?.fit();
      terminalHandleRef.current?.focus();
    }, 80);
  }, []);

  const focusFilesWindow = useCallback(() => {
    setFilesWin((prev) => ({ ...prev, open: true, minimized: false }));
    setFocusedApp("files");
    triggerFilesRefresh();
  }, [triggerFilesRefresh]);

  const handleDockClickTerminal = useCallback(() => {
    if (!terminalWin.open || terminalWin.minimized) {
      focusTerminalWindow();
    } else if (focusedApp !== "terminal") {
      focusTerminalWindow();
    } else {
      setTerminalWin((prev) => ({ ...prev, minimized: true }));
    }
  }, [focusTerminalWindow, focusedApp, terminalWin.minimized, terminalWin.open]);

  const handleDockClickFiles = useCallback(() => {
    if (!filesWin.open || filesWin.minimized) {
      focusFilesWindow();
    } else if (focusedApp !== "files") {
      focusFilesWindow();
    } else {
      setFilesWin((prev) => ({ ...prev, minimized: true }));
    }
  }, [filesWin.minimized, filesWin.open, focusFilesWindow, focusedApp]);

  const handleSyncFilesFromTerminal = useCallback(async () => {
    const cwd = await controllerRef.current?.getActiveTerminalCwd();
    if (cwd) {
      setFilesCurrentPath(cwd);
      triggerFilesRefresh();
      flashFeedback(`Fichiers synchronisé sur ${cwd}`);
    } else {
      triggerFilesRefresh();
    }
  }, [flashFeedback, triggerFilesRefresh]);

  const handleOpenDirInTerminal = useCallback(
    (dirPath: string) => {
      controllerRef.current?.cdInTerminal(dirPath);
      focusTerminalWindow();
      flashFeedback(`Terminal placé dans ${dirPath}`);
    },
    [flashFeedback, focusTerminalWindow]
  );

  // Met à jour le chemin personnel si l'utilisateur est renommé à chaud
  useEffect(() => {
    setFilesCurrentPath((prev) =>
      prev.startsWith("/home/") && !prev.startsWith(`/home/${credentials.username}`)
        ? `/home/${credentials.username}`
        : prev
    );
  }, [credentials.username]);

  useEffect(() => {
    setIsCrossOriginIsolated(Boolean(window.crossOriginIsolated));
  }, []);

  // Diffuse le contexte VM au tracker de présence temps réel (tableau de bord Admin)
  useEffect(() => {
    broadcastVmPresenceContext({
      vmUsername: credentials.username,
      vmHostname: credentials.hostname,
      vmStatus: status,
    });
  }, [credentials.hostname, credentials.username, status]);

  const startVM = useCallback(
    async (
      media: VMBootMedia,
      overrideCredentials = credentials,
      overrideRelayUrl?: string,
      overrideRelayType?: NetworkRelayType
    ) => {
      bootMediaRef.current = media;
      setBootLogs("");
      setErrorMessage(null);

      if (controllerRef.current) {
        await controllerRef.current.destroy();
        controllerRef.current = null;
      }

      terminalHandleRef.current?.reset();

      const controller = new V86DebianController({
        onStatusChange: (nextStatus, detail) => {
          setStatus(nextStatus);
          setStatusDetail(detail);
        },
        onSerialOutput: (text) => {
          terminalHandleRef.current?.write(text);
        },
        onBootLog: (chunk) => {
          setBootLogs((prev) => {
            const combined = prev + chunk;
            return combined.length > 24_000
              ? combined.slice(-24_000)
              : combined;
          });
        },
        onDownloadProgress: (progress) => {
          setDownloadProgress(progress);
        },
        onReady: () => {
          setDownloadProgress(null);
          terminalHandleRef.current?.reset();
          terminalHandleRef.current?.focus();
        },
        onTerminalExit: () => {
          setTerminalWin((prev) => ({
            ...prev,
            open: false,
            minimized: false,
          }));
          terminalHandleRef.current?.reset();
          setFocusedApp((prev) => (prev === "terminal" ? "files" : prev));
        },
        onError: (msg) => {
          setErrorMessage(msg);
        },
      });

      controllerRef.current = controller;

      const geometry = terminalHandleRef.current?.getGeometry() ?? {
        cols: 100,
        rows: 30,
      };

      try {
        await controller.start({
          runtimeConfig,
          media,
          credentials: overrideCredentials,
          geometry,
          relayUrl: overrideRelayUrl ?? relayUrl,
          relayType: overrideRelayType ?? relayType,
        });
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Erreur inattendue au démarrage de v86.";
        setStatus("error");
        setErrorMessage(msg);
      }
    },
    [credentials, relayType, relayUrl, runtimeConfig]
  );

  /**
   * Prépare les BIOS et démarre immédiatement la VM Debian 12 en mode léger :
   * - Si déjà en cache OPFS -> lecture directe du `File` en mode `async: true` (0 Mo de RAM disque, 100% hors-ligne)
   * - Sinon -> streaming HTTP `Range` à la demande (`async: true`, démarre en ~2s sans télécharger 1,5 Go d'un coup)
   */
  const hydrateFromOpfsAndBoot = useCallback(
    async (params: {
      imageUrl: string;
      stateUrl: string;
      resumeSavedSession: boolean;
      restoreHomeArchive?: boolean;
      overrideRelayUrl?: string;
      overrideRelayType?: NetworkRelayType;
    }) => {
      setErrorMessage(null);
      void opfsStorage.requestPersistence();

      // Force automatiquement la migration vers la nouvelle image Debian complète (avec gcc, ssh, etc.)
      // sans effacer hors-ligne et en préservant identifiants + archive /home OPFS.
      const purged = await opfsStorage.purgeIncompatibleLegacyCaches({
        expectedDiskSha256: runtimeConfig.debianImageSha256,
        expectedStateUrl: params.stateUrl,
      });
      let effectiveCredentials = credentials;
      if (purged.preservedCredentials) {
        effectiveCredentials = {
          ...credentials,
          username: purged.preservedCredentials.username,
          hostname: purged.preservedCredentials.hostname,
        };
        setCredentials(effectiveCredentials);
        saveUserPreferences(purged.preservedCredentials);
      }
      if (purged.purgedSession) {
        setLastSavedAt(null);
        flashFeedback(
          "Mise à jour forcée : nouvelle version Debian — restauration automatique de vos fichiers & historique"
        );
      }

      const cachedDiskFile = await opfsStorage.getCachedDiskFile(
        params.imageUrl
      );
      if (!cachedDiskFile && !params.imageUrl) {
        setStatus("needs-image");
        setStatusDetail(
          "Aucune image disque Debian en cache OPFS ni URL CDN configurée."
        );
        return;
      }

      try {
        setStatus("downloading-assets");
        setStatusDetail(
          cachedDiskFile
            ? "Ouverture de l'image Debian depuis le cache local OPFS..."
            : "Connexion au streaming disque Debian (HTTP Range)..."
        );

        const biosAssets = await opfsStorage.ensureBiosAssets();

        let diskMedia: Pick<VMBootMedia, "hdaFile" | "hdaUrl" | "hdaSizeBytes">;
        if (cachedDiskFile) {
          setDownloadProgress({
            assetName:
              cachedDiskFile.meta?.label || "Debian Linux",
            loadedBytes: cachedDiskFile.file.size,
            totalBytes: cachedDiskFile.file.size,
            percent: 100,
            fromCache: true,
          });
          diskMedia = {
            hdaFile: cachedDiskFile.file,
            hdaSizeBytes: cachedDiskFile.file.size,
          };
        } else {
          const isConfiguredDefault =
            params.imageUrl === runtimeConfig.debianImageUrl;
          const knownSize = isConfiguredDefault
            ? runtimeConfig.debianImageSizeBytes
            : null;
          const effectiveSizeBytes =
            knownSize ??
            (await opfsStorage.probeRemoteFileSize(params.imageUrl));

          diskMedia = {
            hdaUrl: params.imageUrl,
            hdaSizeBytes: effectiveSizeBytes,
          };
        }

        await refreshOfflineReadiness();

        // 1. Reprise d'une session utilisateur sauvegardée compatible avec l'image disque actuelle
        if (params.resumeSavedSession && !purged.purgedSession) {
          const saved = await opfsStorage.loadUserSession();
          const shaMatches =
            !runtimeConfig.debianImageSha256 ||
            saved?.metadata.imageSha256 === runtimeConfig.debianImageSha256 ||
            (typeof navigator !== "undefined" && navigator.onLine === false);
          if (
            saved &&
            saved.metadata.version >= CURRENT_SESSION_VERSION &&
            shaMatches
          ) {
            const restoredCreds = {
              ...effectiveCredentials,
              username: saved.metadata.username,
              hostname: saved.metadata.hostname,
            };
            if (saved.metadata.sessionName) {
              setSessionName(saved.metadata.sessionName);
            }
            setCredentials(restoredCreds);
            setLastSavedAt(saved.metadata.updatedAt);

            await startVM(
              {
                ...diskMedia,
                stateBuffer: saved.buffer,
                biosBuffer: biosAssets.biosBuffer,
                vgaBiosBuffer: biosAssets.vgaBiosBuffer,
                isSavedUserSession: true,
              },
              restoredCreds,
              params.overrideRelayUrl,
              params.overrideRelayType
            );
            return;
          } else if (saved) {
            await opfsStorage.clearSavedSession();
            setLastSavedAt(null);
          }
        }

        // 2. Sinon, tente le snapshot mémoire de démarrage rapide (cache RAM puis OPFS/réseau)
        let initStateBuffer: ArrayBuffer | undefined;
        if (params.stateUrl) {
          if (cachedInitStateRef.current?.url === params.stateUrl) {
            initStateBuffer = cachedInitStateRef.current.buffer;
          } else {
            setStatusDetail("Vérification du snapshot de démarrage rapide...");
            const fetchedState = await opfsStorage.ensureInitialState({
              url: params.stateUrl,
              onProgress: (p) => setDownloadProgress(p),
            });
            if (fetchedState) {
              cachedInitStateRef.current = {
                url: params.stateUrl,
                buffer: fetchedState,
              };
              initStateBuffer = fetchedState;
            }
          }
        }

        // Restaure automatiquement l'archive /home sauvegardée (OPFS local en priorité, puis Google Drive
        // si l'utilisateur démarre sur un nouvel appareil ou après réinstallation)
        let homeArchiveBuffer: ArrayBuffer | undefined;
        if (params.restoreHomeArchive !== false) {
          const savedHome = await opfsStorage.loadUserHomeArchive();
          if (
            savedHome &&
            (purged.purgedSession ||
              params.resumeSavedSession ||
              savedHome.metadata.username === effectiveCredentials.username)
          ) {
            homeArchiveBuffer = savedHome.buffer;
          } else if (activeStorageModeRef.current === "google-drive") {
            const currentDrive = loadGoogleDriveState();
            if (currentDrive && !currentDrive.needsReconnect) {
              setStatusDetail("Restauration de vos fichiers depuis Google Drive...");
              const fromDrive = await downloadHomeArchiveFromDrive(
                effectiveCredentials.username
              );
              if (fromDrive?.buffer) {
                homeArchiveBuffer = fromDrive.buffer;
                await opfsStorage.saveUserHomeArchive(fromDrive.buffer, {
                  sessionName,
                  username: effectiveCredentials.username,
                  hostname: effectiveCredentials.hostname,
                  storageMode: "google-drive",
                  storageLabel: currentDrive.email || undefined,
                });
              }
            }
          }
        }

        await startVM(
          {
            ...diskMedia,
            stateBuffer: initStateBuffer,
            homeArchiveBuffer,
            biosBuffer: biosAssets.biosBuffer,
            vgaBiosBuffer: biosAssets.vgaBiosBuffer,
            isSavedUserSession: false,
          },
          effectiveCredentials,
          params.overrideRelayUrl,
          params.overrideRelayType
        );
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Impossible de préparer l'environnement Debian.";
        setStatus("error");
        setErrorMessage(msg);
      }
    },
    [credentials, flashFeedback, refreshOfflineReadiness, runtimeConfig, startVM]
  );

  const handleTerminalMount = useCallback(
    (handle: DebianTerminalViewHandle) => {
      terminalHandleRef.current = handle;

      const effectiveImageUrl =
        initialIntent.customImageUrl || runtimeConfig.debianImageUrl;
      const effectiveStateUrl =
        initialIntent.customStateUrl || runtimeConfig.debianStateUrl;

      void hydrateFromOpfsAndBoot({
        imageUrl: effectiveImageUrl,
        stateUrl: effectiveStateUrl,
        resumeSavedSession: initialIntent.resumeSavedSession,
      });
    },
    [hydrateFromOpfsAndBoot, initialIntent, runtimeConfig]
  );

  // Verrouille /home en lecture seule au niveau noyau Linux (EROFS) si le stockage actif est plein,
  // ou le déverrouille dès que l'utilisateur change de stockage / libère de l'espace.
  const applyStorageLockState = useCallback(
    async (locked: boolean, openModal = false) => {
      setStorageWriteLocked(locked);
      if (openModal && locked) {
        setStorageFullModalOpen(true);
      } else if (!locked) {
        setStorageFullModalOpen(false);
      }
      if (controllerRef.current && status === "ready") {
        await controllerRef.current.setHomeReadOnly(locked);
      }
    },
    [status]
  );

  // Sauvegarde manuelle & automatique de /home (.tar.gz) + état mémoire v86 dans OPFS
  // Gère proprement tous les cas limites : disque PC plein, Google Drive plein, quota navigateur saturé, hors-ligne.
  const handleSaveSession = useCallback(
    async (silent = false) => {
      if (!controllerRef.current || status !== "ready") {
        return;
      }
      if (inFlightSavePromiseRef.current) {
        await inFlightSavePromiseRef.current;
        return;
      }
      const runSave = async () => {
        setIsSavingSession(true);
        let browserQuotaHit = false;
        const alertBox: { current: StorageAlertState | null } = { current: null };
        const getAlert = (): StorageAlertState | null => alertBox.current;
        const chosenModeForMeta = activeStorageModeRef.current;
        const currentDriveForMeta = loadGoogleDriveState();
        const storageLabelForMeta =
          chosenModeForMeta === "google-drive"
            ? currentDriveForMeta?.email || "Google Drive"
            : chosenModeForMeta === "pc-folder" && linkedPcFolder
              ? `${linkedPcFolder.parentName}/${linkedPcFolder.workspaceFolderName}`
              : "Navigateur (OPFS)";

        try {
          // 1. Sauvegarde PRIORITAIRE et légère de /home/<user> (.tar.gz) dans OPFS (survit aux updates Debian)
          const homeArchive = await controllerRef.current!
            .exportHomeArchive(credentials.username, true)
            .catch(() => null);
          if (homeArchive && homeArchive.byteLength > 0) {
            try {
              await opfsStorage.saveUserHomeArchive(homeArchive, {
                sessionName,
                username: credentials.username,
                hostname: credentials.hostname,
                storageMode: chosenModeForMeta,
                storageLabel: storageLabelForMeta,
              });
            } catch (homeErr) {
              if (isQuotaExceededError(homeErr)) {
                browserQuotaHit = true;
                alertBox.current = {
                  level: "error",
                  code: "BROWSER_FULL",
                  title: "Stockage du navigateur saturé (~2 Go atteints)",
                  message:
                    "Le navigateur n'a plus assez d'espace libre. Basculez vers votre Google Drive ou un dossier sur votre PC pour continuer sans rien perdre.",
                };
              }
            }
          }

          // 2. Sauvegarde de l'état mémoire complet v86 (protégée contre QuotaExceededError sans toucher à /home)
          if (!browserQuotaHit && controllerRef.current) {
            try {
              const stateBuffer = await controllerRef.current.saveState();
              if (
                !cleanBootStateRef.current &&
                !bootMediaRef.current?.isSavedUserSession
              ) {
                cleanBootStateRef.current = stateBuffer;
              }
              const meta = await opfsStorage.saveUserSession(stateBuffer, {
                sessionName,
                username: credentials.username,
                hostname: credentials.hostname,
                imageSha256: runtimeConfig.debianImageSha256,
                storageMode: chosenModeForMeta,
                storageLabel: storageLabelForMeta,
              });
              saveLaunchIntent({
                sessionName,
                credentials,
                resumeSavedSession: true,
                storageMode: chosenModeForMeta,
              });
              setLastSavedAt(meta.updatedAt);
            } catch (stateErr) {
              if (isQuotaExceededError(stateErr)) {
                browserQuotaHit = true;
                alertBox.current = {
                  level: "error",
                  code: "BROWSER_FULL",
                  title: "Quota navigateur saturé (~2 Go)",
                  message:
                    "Vos fichiers /home restent protégés, mais l'espace du navigateur est plein. Choisissez Google Drive ou un dossier sur votre PC pour continuer.",
                };
              } else {
                throw stateErr;
              }
            }
          }

          // 3 & 4. Synchronisation STRICTEMENT sur le mode de stockage choisi par l'utilisateur
          // (Google Drive UNIQUEMENT si mode "google-drive" ; Disque PC UNIQUEMENT si mode "pc-folder")
          const chosenMode = activeStorageModeRef.current;
          const currentDrive = loadGoogleDriveState();
          let syncedToDrive = false;
          let syncedToPc = false;
          const syncJobs: Promise<void>[] = [];

          if (
            chosenMode === "google-drive" &&
            homeArchive &&
            homeArchive.byteLength > 0 &&
            currentDrive &&
            !currentDrive.needsReconnect
          ) {
            syncJobs.push(
              uploadHomeArchiveToDrive(credentials.username, homeArchive)
                .then((driveRes) => {
                  syncedToDrive = driveRes.ok;
                  setDriveState(loadGoogleDriveState());
                  if (!driveRes.ok && driveRes.errorCode) {
                    if (driveRes.errorCode === "DRIVE_FULL") {
                      const msg =
                        driveRes.errorMessage ||
                        "Votre espace Google Drive est plein. Libérez de l'espace ou basculez vers le disque PC / navigateur.";
                      alertBox.current = {
                        level: "error",
                        code: "DRIVE_FULL",
                        title: "Google Drive plein",
                        message: msg,
                      };
                      setDriveFeedback(msg);
                    } else if (driveRes.errorCode === "AUTH_EXPIRED") {
                      alertBox.current = {
                        level: "warning",
                        code: "DRIVE_AUTH_EXPIRED",
                        title: "Reconnexion Google Drive requise",
                        message:
                          driveRes.errorMessage ||
                          "Reconnectez Google Drive dans Paramètres.",
                      };
                    } else if (
                      driveRes.errorCode === "OFFLINE" &&
                      !alertBox.current
                    ) {
                      alertBox.current = {
                        level: "warning",
                        code: "OFFLINE_PENDING",
                        title: "Hors ligne — synchro Drive en attente",
                        message:
                          driveRes.errorMessage ||
                          "Envoi Google Drive automatique au retour d'Internet.",
                      };
                    }
                  }
                })
                .catch(() => undefined)
            );
          }

          if (
            chosenMode === "pc-folder" &&
            linkedPcFolder?.granted &&
            !pcSyncInFlightRef.current
          ) {
            syncJobs.push(
              (async () => {
                pcSyncInFlightRef.current = true;
                try {
                  const subdir = await getWorkspaceSubdirHandle(
                    linkedPcFolder.parentHandle,
                    credentials.username,
                    true
                  );
                  if (!subdir) {
                    alertBox.current = {
                      level: "warning",
                      code: "PERMISSION_LOST",
                      title: "Dossier PC introuvable ou non autorisé",
                      message:
                        "Réactivez ou choisissez à nouveau votre dossier PC dans Paramètres (vos fichiers restent sauvegardés localement).",
                    };
                    setLinkedPcFolder((prev) =>
                      prev ? { ...prev, granted: false } : prev
                    );
                    return;
                  }
                  let tarBuf = homeArchive
                    ? await gunzipArrayBuffer(homeArchive)
                    : null;
                  if (!tarBuf && controllerRef.current) {
                    tarBuf = await controllerRef.current
                      .exportHomeArchive(credentials.username, false)
                      .catch(() => null);
                  }
                  if (tarBuf) {
                    const writeRes = await writeTarToPcFolder(tarBuf, subdir);
                    if (writeRes.ok) {
                      syncedToPc = true;
                    } else if (writeRes.errorCode === "DISK_FULL") {
                      const msg =
                        writeRes.errorMessage ||
                        "Le disque dur de votre ordinateur est plein. Libérez de l'espace ou basculez vers Google Drive / navigateur.";
                      alertBox.current = {
                        level: "error",
                        code: "DISK_FULL",
                        title: "Disque dur du PC plein",
                        message: msg,
                      };
                      setPcSyncFeedback(msg);
                    } else if (
                      writeRes.errorCode === "PERMISSION_LOST" ||
                      writeRes.errorCode === "FOLDER_MISSING"
                    ) {
                      const msg =
                        writeRes.errorMessage ||
                        "Réactivez l'accès au dossier PC dans Paramètres.";
                      alertBox.current = {
                        level: "warning",
                        code: "PERMISSION_LOST",
                        title: "Accès au dossier PC interrompu",
                        message: msg,
                      };
                      setLinkedPcFolder((prev) =>
                        prev ? { ...prev, granted: false } : prev
                      );
                      setPcSyncFeedback(msg);
                    }
                  }
                } finally {
                  pcSyncInFlightRef.current = false;
                }
              })()
            );
          }

          if (syncJobs.length > 0) {
            await Promise.allSettled(syncJobs);
          }

          const finalAlert = getAlert();
          if (finalAlert) {
            setStorageAlert(finalAlert);
            const isFullError =
              finalAlert.code === "BROWSER_FULL" ||
              finalAlert.code === "DRIVE_FULL" ||
              finalAlert.code === "DISK_FULL";
            if (isFullError) {
              await applyStorageLockState(true, true);
            }
            if (!silent) {
              flashFeedback(finalAlert.title);
            }
          } else {
            setStorageAlert((prev) =>
              prev?.code === "BROWSER_NEAR_FULL" ? prev : null
            );
            if (storageWriteLocked) {
              await applyStorageLockState(false);
            }
            if (!silent) {
              flashFeedback(
                syncedToDrive
                  ? "Sauvegardé automatiquement (local + Google Drive)"
                  : syncedToPc && linkedPcFolder
                    ? `Sauvegardé automatiquement dans ${linkedPcFolder.workspaceFolderName}`
                    : "Session & fichiers sauvegardés automatiquement"
              );
            }
          }
          void refreshStorageQuotas();
          broadcastAppSync("session-saved");
        } catch (err) {
          if (!silent) {
            flashFeedback(
              err instanceof Error
                ? `Erreur sauvegarde : ${err.message}`
                : "Échec de la sauvegarde"
            );
          }
        } finally {
          setIsSavingSession(false);
          inFlightSavePromiseRef.current = null;
        }
      };

      const p = runSave();
      inFlightSavePromiseRef.current = p;
      await p;
    },
    [
      applyStorageLockState,
      credentials,
      flashFeedback,
      linkedPcFolder,
      refreshStorageQuotas,
      runtimeConfig.debianImageSha256,
      sessionName,
      status,
      storageWriteLocked,
    ]
  );

  // Sauvegarde d'urgence automatique avant tout rechargement forcé du Service Worker (0 perte de données)
  useEffect(() => {
    return registerBeforeReloadHook(async () => {
      if (controllerRef.current && status === "ready") {
        await handleSaveSession(true);
      }
    });
  }, [handleSaveSession, registerBeforeReloadHook, status]);

  // Synchronise bidirectionnellement en arrière-plan au rattachement / réactivation du dossier PC
  const hydrateAndSyncPcFolder = useCallback(
    async (info: LinkedPcFolderInfo, notifyOnDone = false) => {
      if (!controllerRef.current || status !== "ready") {
        // Si Debian est encore en train de démarrer, mémorise pour synchroniser dès que la VM est prête
        pendingPcSyncRef.current = info;
        return;
      }
      if (pcSyncInFlightRef.current) return;
      pcSyncInFlightRef.current = true;
      try {
        const subdir = await getWorkspaceSubdirHandle(
          info.parentHandle,
          credentials.username,
          true
        );
        if (!subdir) return;

        // 1. Si le dossier PC contient déjà des fichiers d'une session précédente, les importe automatiquement
        const packed = await packPcFolderToTar(subdir).catch(() => null);
        if (packed && packed.filesPacked > 0) {
          await controllerRef.current
            .importHomeArchive(credentials.username, packed.tarBuffer, false)
            .catch(() => undefined);
          triggerFilesRefresh();
        }

        // 2. Exporte l'état de /home et n'écrit sur le PC QUE les fichiers nouveaux ou modifiés (diff intelligent)
        const tarBuf = await controllerRef.current
          .exportHomeArchive(credentials.username, false)
          .catch(() => null);
        if (tarBuf) {
          const res = await writeTarToPcFolder(tarBuf, subdir);
          if (!res.ok) {
            const alert: StorageAlertState = {
              level: res.errorCode === "DISK_FULL" ? "error" : "warning",
              code:
                res.errorCode === "DISK_FULL" ? "DISK_FULL" : "PERMISSION_LOST",
              title:
                res.errorCode === "DISK_FULL"
                  ? "Disque dur du PC plein"
                  : "Accès au dossier PC interrompu",
              message:
                res.errorMessage ||
                "Impossible d'écrire dans le dossier PC (vos fichiers restent sauvegardés localement).",
            };
            setStorageAlert(alert);
            setPcSyncFeedback(alert.message);
            if (res.errorCode === "DISK_FULL") {
              await applyStorageLockState(true, true);
            } else {
              setLinkedPcFolder((prev) =>
                prev ? { ...prev, granted: false } : prev
              );
            }
            return;
          }
          setStorageAlert((prev) =>
            prev?.code === "DISK_FULL" ||
            prev?.code === "PERMISSION_LOST" ||
            prev?.code === "BROWSER_FULL" ||
            prev?.code === "DRIVE_FULL"
              ? null
              : prev
          );
          await applyStorageLockState(false);
          if (notifyOnDone) {
            const detail =
              res.filesWritten > 0
                ? `${res.filesWritten} fichier${res.filesWritten > 1 ? "s" : ""} synchronisé${res.filesWritten > 1 ? "s" : ""}`
                : "déjà à jour";
            const msg = `Synchro automatique active dans ${info.parentName}/${info.workspaceFolderName} (${detail})`;
            setPcSyncFeedback(msg);
            flashFeedback(msg);
          }
        }
      } finally {
        pcSyncInFlightRef.current = false;
      }
    },
    [credentials.username, flashFeedback, status, triggerFilesRefresh]
  );

  // Rechargement automatique depuis le dossier PC au démarrage si la permission est déjà active
  // (ou si l'utilisateur vient de choisir son dossier pendant le boot de Debian)
  useEffect(() => {
    if (status !== "ready") {
      didInitialPcRestoreRef.current = false;
      return;
    }
    if (pendingPcSyncRef.current) {
      const pending = pendingPcSyncRef.current;
      pendingPcSyncRef.current = null;
      didInitialPcRestoreRef.current = true;
      void hydrateAndSyncPcFolder(pending, true);
      return;
    }
    if (
      activeStorageMode === "pc-folder" &&
      !didInitialPcRestoreRef.current &&
      linkedPcFolder?.granted &&
      !bootMediaRef.current?.isSavedUserSession
    ) {
      didInitialPcRestoreRef.current = true;
      void hydrateAndSyncPcFolder(linkedPcFolder, false);
    }
  }, [activeStorageMode, hydrateAndSyncPcFolder, linkedPcFolder, status]);

  // Liaison automatique d'un dossier réel du PC : confirmation instantanée, synchro fluide en arrière-plan
  const handleLinkPcFolder = useCallback(async () => {
    setPcSyncBusy(true);
    setPcSyncFeedback(null);
    try {
      const info = await pickAndLinkPcFolder(credentials.username);
      if (!info) return;
      saveStoredStorageChoice("pc-folder");
      setActiveStorageMode("pc-folder");
      setLinkedPcFolder(info);
      setStorageAlert(null);
      await applyStorageLockState(false);
      void opfsStorage.patchSavedSessionMetadata({
        storageMode: "pc-folder",
        storageLabel: `${info.parentName}/${info.workspaceFolderName}`,
      });
      broadcastAppSync("storage-changed");
      const instantMsg = `Dossier ${info.parentName}/${info.workspaceFolderName} lié · synchronisation en cours...`;
      setPcSyncFeedback(instantMsg);
      flashFeedback(`Dossier ${info.workspaceFolderName} lié`);
      // Libère immédiatement le bouton et lance la synchronisation en arrière-plan
      void hydrateAndSyncPcFolder(info, true);
    } catch (err) {
      setPcSyncFeedback(
        err instanceof Error ? err.message : "Impossible d'autoriser ce dossier."
      );
    } finally {
      setPcSyncBusy(false);
    }
  }, [credentials.username, flashFeedback, hydrateAndSyncPcFolder]);

  // Réactive ou bascule en 1 clic vers le dossier PC déjà lié
  const handleReactivatePcFolder = useCallback(async () => {
    if (!linkedPcFolder) return;
    setPcSyncBusy(true);
    setPcSyncFeedback(null);
    try {
      const granted = linkedPcFolder.granted
        ? true
        : await ensurePcFolderPermission(
            linkedPcFolder.parentHandle,
            "readwrite",
            true
          );
      if (!granted) {
        setPcSyncFeedback("Autorisation refusée par le navigateur.");
        return;
      }
      const activeInfo: LinkedPcFolderInfo = { ...linkedPcFolder, granted: true };
      saveStoredStorageChoice("pc-folder");
      setActiveStorageMode("pc-folder");
      setLinkedPcFolder(activeInfo);
      setStorageAlert(null);
      await applyStorageLockState(false);
      void opfsStorage.patchSavedSessionMetadata({
        storageMode: "pc-folder",
        storageLabel: `${activeInfo.parentName}/${activeInfo.workspaceFolderName}`,
      });
      broadcastAppSync("storage-changed");
      const instantMsg = `Disque PC ${activeInfo.workspaceFolderName} activé · synchronisation en cours...`;
      setPcSyncFeedback(instantMsg);
      flashFeedback(`Stockage basculé sur ${activeInfo.workspaceFolderName}`);
      void hydrateAndSyncPcFolder(activeInfo, true);
    } finally {
      setPcSyncBusy(false);
    }
  }, [flashFeedback, hydrateAndSyncPcFolder, linkedPcFolder]);

  // Synchronisation automatique immédiate juste après connexion Google Drive
  const syncAfterDriveConnected = useCallback(
    async (conn: GoogleDriveConnectionState) => {
      setDriveState(conn);
      if (!controllerRef.current || status !== "ready") {
        // Si Debian est encore en train de démarrer, mémorise pour synchroniser dès que la VM est prête
        pendingDriveSyncRef.current = conn;
        return;
      }
      try {
        // 1. Si une sauvegarde existe déjà sur le Drive (ex. venant d'un autre appareil), l'importe automatiquement
        const existing = await downloadHomeArchiveFromDrive(credentials.username);
        if (existing?.buffer) {
          await controllerRef.current
            .importHomeArchive(credentials.username, existing.buffer, true)
            .catch(() => undefined);
          triggerFilesRefresh();
        }
        // 2. Sauvegarde immédiatement l'état courant sur Google Drive
        const fresh = await controllerRef.current
          .exportHomeArchive(credentials.username, true)
          .catch(() => null);
        if (fresh && fresh.byteLength > 0) {
          await opfsStorage.saveUserHomeArchive(fresh, {
            username: credentials.username,
            hostname: credentials.hostname,
          });
          const upRes = await uploadHomeArchiveToDrive(
            credentials.username,
            fresh
          );
          setDriveState(loadGoogleDriveState());
          if (!upRes.ok && upRes.errorCode === "DRIVE_FULL") {
            setStorageAlert({
              level: "error",
              code: "DRIVE_FULL",
              title: "Google Drive plein",
              message:
                upRes.errorMessage ||
                "Votre Google Drive est plein. Libérez de l'espace ou basculez vers le disque PC / navigateur.",
            });
            setDriveFeedback(upRes.errorMessage || "Google Drive plein.");
            await applyStorageLockState(true, true);
          } else if (upRes.ok) {
            setStorageAlert((prev) =>
              prev?.code === "DRIVE_FULL" ||
              prev?.code === "DRIVE_AUTH_EXPIRED" ||
              prev?.code === "BROWSER_FULL" ||
              prev?.code === "DISK_FULL"
                ? null
                : prev
            );
            await applyStorageLockState(false);
            void refreshStorageQuotas();
          }
        }
      } catch {
        // Silencieux : ne bloque jamais la session
      }
    },
    [
      credentials.hostname,
      credentials.username,
      refreshStorageQuotas,
      status,
      triggerFilesRefresh,
    ]
  );

  // Lance la synchro Google Drive différée si l'utilisateur s'est connecté pendant le boot de Debian
  useEffect(() => {
    if (status !== "ready" || !pendingDriveSyncRef.current) return;
    const pendingDrive = pendingDriveSyncRef.current;
    pendingDriveSyncRef.current = null;
    void syncAfterDriveConnected(pendingDrive);
  }, [status, syncAfterDriveConnected]);

  const handleConnectDrive = useCallback(
    async (forceAccountSwitch = false) => {
      // Si Google Drive est déjà connecté (et pas de demande explicite de changement de compte),
      // bascule simplement dessus en 1 clic sans redemander OAuth
      const existing = loadGoogleDriveState();
      if (!forceAccountSwitch && existing && !existing.needsReconnect) {
        saveStoredStorageChoice("google-drive");
        setActiveStorageMode("google-drive");
        setDriveState(existing);
        setStorageAlert(null);
        await applyStorageLockState(false);
        void opfsStorage.patchSavedSessionMetadata({
          storageMode: "google-drive",
          storageLabel: existing.email || "Google Drive",
        });
        broadcastAppSync("storage-changed");
        const msg = `Stockage basculé sur Google Drive (${existing.email || "compte actif"})`;
        setDriveFeedback(msg);
        flashFeedback(msg);
        void syncAfterDriveConnected(existing);
        return;
      }

      setDriveBusy(true);
      setDriveFeedback(
        forceAccountSwitch
          ? "Sélectionnez le nouveau compte Google dans la fenêtre ouverte..."
          : "Choisissez votre compte Google dans la fenêtre ouverte..."
      );
      if (forceAccountSwitch) {
        setDriveQuota(null);
      }
      try {
        const res = await connectGoogleDrive("/terminal");
        if (res.redirected) return;
        if (res.cancelled) {
          setDriveFeedback(null);
          return;
        }
        if (!res.ok || !res.connection) {
          setDriveFeedback(
            res.error || "Impossible de connecter Google Drive."
          );
          return;
        }
        saveStoredStorageChoice("google-drive");
        setActiveStorageMode("google-drive");
        setDriveState(res.connection);
        setDriveQuota(null);
        setStorageAlert(null);
        await applyStorageLockState(false);
        void opfsStorage.patchSavedSessionMetadata({
          storageMode: "google-drive",
          storageLabel: res.connection.email || "Google Drive",
        });
        broadcastAppSync("storage-changed");
        const msg = forceAccountSwitch
          ? `Compte Google Drive changé : ${res.connection.email || "compte vérifié"}`
          : `Google Drive connecté (${res.connection.email || "compte vérifié"}) · synchro auto active`;
        setDriveFeedback(msg);
        flashFeedback(msg);
        void refreshStorageQuotas();
        void syncAfterDriveConnected(res.connection);
      } finally {
        setDriveBusy(false);
      }
    },
    [applyStorageLockState, flashFeedback, refreshStorageQuotas, syncAfterDriveConnected]
  );

  const handleUpdateSessionName = useCallback(
    async (nextName: string) => {
      const cleaned = nextName.trim().slice(0, 48) || "Ma session Debian";
      setSessionName(cleaned);
      saveUserPreferences({ sessionName: cleaned });
      saveLaunchIntent({
        sessionName: cleaned,
        credentials,
        resumeSavedSession: true,
        storageMode: activeStorageModeRef.current,
      });
      await opfsStorage.patchSavedSessionMetadata({ sessionName: cleaned });
      broadcastAppSync("session-saved");
      flashFeedback(`Session renommée : ${cleaned}`);
    },
    [credentials, flashFeedback]
  );

  const handleDisconnectDrive = useCallback(() => {
    disconnectGoogleDrive();
    setDriveState(null);
    if (activeStorageModeRef.current === "google-drive") {
      saveStoredStorageChoice("browser");
      setActiveStorageMode("browser");
    }
    setDriveFeedback("Google Drive déconnecté (sauvegarde locale conservée).");
    flashFeedback("Google Drive déconnecté");
  }, [flashFeedback]);

  const handleUnlinkPcFolder = useCallback(async () => {
    await unlinkPcFolder();
    setLinkedPcFolder(null);
    if (activeStorageModeRef.current === "pc-folder") {
      saveStoredStorageChoice("browser");
      setActiveStorageMode("browser");
    }
    setPcSyncFeedback("Dossier PC délié (sauvegarde automatique navigateur conservée).");
    flashFeedback("Dossier PC délié");
  }, [flashFeedback]);

  // Permet à toute session existante de basculer proprement vers le stockage navigateur uniquement
  // (conserve la connexion Drive / le lien PC en veille pour rebasculer en 1 clic sans tout reconfigurer)
  const handleSwitchToBrowserOnly = useCallback(async () => {
    saveStoredStorageChoice("browser");
    setActiveStorageMode("browser");
    setStorageAlert(null);
    setPcSyncFeedback(null);
    setDriveFeedback(null);
    await applyStorageLockState(false);
    void opfsStorage.patchSavedSessionMetadata({
      storageMode: "browser",
      storageLabel: "Navigateur (OPFS)",
    });
    broadcastAppSync("storage-changed");
    flashFeedback("Stockage basculé sur le navigateur (~2 Go) uniquement");
    void refreshStorageQuotas();
  }, [applyStorageLockState, flashFeedback, refreshStorageQuotas]);

  // 1ʳᵉ sauvegarde automatique rapide (4s après boot) + sauvegarde périodique (60s)
  useEffect(() => {
    if (status !== "ready") {
      didInitialAutoSaveRef.current = false;
      return;
    }

    let initialTimer: number | null = null;
    if (!didInitialAutoSaveRef.current) {
      didInitialAutoSaveRef.current = true;
      initialTimer = window.setTimeout(() => {
        void handleSaveSession(true);
      }, INITIAL_AUTO_SAVE_DELAY_MS);
    }

    const intervalTimer = window.setInterval(() => {
      void handleSaveSession(true);
    }, AUTO_SAVE_INTERVAL_MS);

    return () => {
      if (initialTimer) window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
    };
  }, [handleSaveSession, status]);

  const handleReturnHome = useCallback(async () => {
    if (isReturningHomeRef.current) return;
    isReturningHomeRef.current = true;
    try {
      if (controllerRef.current && status === "ready") {
        await Promise.race([
          handleSaveSession(true),
          new Promise<void>((resolve) => window.setTimeout(resolve, 12_000)),
        ]);
      }
    } finally {
      isReturningHomeRef.current = false;
      router.push("/");
    }
  }, [handleSaveSession, router, status]);

  // Éteint proprement la machine Debian (sauvegarde auto + arrêt VM + retour direct à l'accueil)
  const handlePowerOff = useCallback(async () => {
    if (isShuttingDown || isReturningHomeRef.current) return;
    setIsShuttingDown(true);
    isReturningHomeRef.current = true;
    try {
      if (controllerRef.current && status === "ready") {
        await Promise.race([
          handleSaveSession(true),
          new Promise<void>((resolve) => window.setTimeout(resolve, 12_000)),
        ]);
      }
      if (controllerRef.current) {
        await Promise.race([
          controllerRef.current.destroy(),
          new Promise<void>((resolve) => window.setTimeout(resolve, 3_000)),
        ]);
        controllerRef.current = null;
      }
    } finally {
      isReturningHomeRef.current = false;
      setIsShuttingDown(false);
      router.push("/");
    }
  }, [handleSaveSession, isShuttingDown, router, status]);

  // Mises à jour à chaud depuis le panneau Paramètres (sans fermer le terminal)
  const handleHotUpdateUsername = useCallback(
    async (nextUsername: string): Promise<HotUpdateResult> => {
      if (!controllerRef.current) {
        return {
          ok: false,
          channel: "ttyS1",
          message: "VM Debian non démarrée.",
        };
      }
      const res = await controllerRef.current.updateUsernameHot(
        credentials.username,
        nextUsername
      );
      if (res.ok) {
        setCredentials((prev) => ({ ...prev, username: nextUsername }));
        saveUserPreferences({ username: nextUsername });
        setLinkedPcFolder((prev) =>
          prev
            ? {
                ...prev,
                workspaceFolderName: getWorkspaceFolderName(nextUsername),
              }
            : prev
        );
        saveLaunchIntent({
          credentials: { ...credentials, username: nextUsername },
          resumeSavedSession: true,
          storageMode: activeStorageModeRef.current,
        });
        flashFeedback(`Utilisateur renommé : ${nextUsername}`);
      }
      return res;
    },
    [credentials, flashFeedback]
  );

  const handleHotUpdateHostname = useCallback(
    async (
      nextHostname: string,
      options?: { reloadShell?: boolean }
    ): Promise<HotUpdateResult> => {
      if (!controllerRef.current) {
        return {
          ok: false,
          channel: "ttyS1",
          message: "VM Debian non démarrée.",
        };
      }
      const res = await controllerRef.current.updateHostnameHot(
        nextHostname,
        options
      );
      if (res.ok) {
        setCredentials((prev) => ({ ...prev, hostname: nextHostname }));
        saveUserPreferences({ hostname: nextHostname });
        flashFeedback(`Hostname mis à jour : ${nextHostname}`);
      }
      return res;
    },
    [flashFeedback]
  );

  const handleHotUpdatePasswords = useCallback(
    async (params: {
      username?: string;
      userPassword?: string;
      rootPassword?: string;
    }): Promise<HotUpdateResult> => {
      if (!controllerRef.current) {
        return {
          ok: false,
          channel: "ttyS1",
          message: "VM Debian non démarrée.",
        };
      }
      const res = await controllerRef.current.updatePasswordsHot({
        username: params.username ?? credentials.username,
        userPassword: params.userPassword,
        rootPassword: params.rootPassword,
      });
      if (res.ok) {
        setCredentials((prev) => ({
          ...prev,
          userPassword: params.userPassword ?? prev.userPassword,
          rootPassword: params.rootPassword ?? prev.rootPassword,
        }));
        flashFeedback("Mots de passe Debian mis à jour");
      }
      return res;
    },
    [credentials.username, flashFeedback]
  );

  const handleSaveRelayConfig = useCallback(
    (
      nextRelayUrl: string,
      nextRelayType: NetworkRelayType,
      restartNow: boolean
    ) => {
      setRelayUrl(nextRelayUrl);
      setRelayType(nextRelayType);
      saveUserPreferences({
        customRelayUrl: nextRelayUrl,
        customRelayType: nextRelayType,
      });
      flashFeedback("Configuration du relais enregistrée");

      if (restartNow && bootMediaRef.current) {
        setSettingsOpen(false);
        void startVM(
          bootMediaRef.current,
          credentials,
          nextRelayUrl,
          nextRelayType
        );
      }
    },
    [credentials, flashFeedback, startVM]
  );

  const handleResetMachine = useCallback(
    async (options: {
      deletePcFolder: boolean;
      deleteDriveBackup: boolean;
    }) => {
      if (options.deletePcFolder) {
        await deleteWorkspaceSubdirOnPc(credentials.username);
        await unlinkPcFolder();
        setLinkedPcFolder(null);
        if (activeStorageModeRef.current === "pc-folder") {
          saveStoredStorageChoice("browser");
          setActiveStorageMode("browser");
        }
      }
      if (options.deleteDriveBackup) {
        await deleteHomeArchiveFromDrive(credentials.username);
        setDriveState(loadGoogleDriveState());
        setDriveQuota(null);
      }
      await Promise.all([
        opfsStorage.clearSavedSession(),
        opfsStorage.clearUserHomeArchive(),
      ]);
      setLastSavedAt(null);
      setStorageAlert(null);
      setStorageWriteLocked(false);
      setStorageFullModalOpen(false);
      setPcSyncFeedback(null);
      setDriveFeedback(null);
      broadcastAppSync("session-deleted");
      flashFeedback("Session réinitialisée — redémarrage propre de Debian");

      const effectiveImageUrl =
        initialIntent.customImageUrl || runtimeConfig.debianImageUrl;
      const effectiveStateUrl =
        initialIntent.customStateUrl || runtimeConfig.debianStateUrl;

      await hydrateFromOpfsAndBoot({
        imageUrl: effectiveImageUrl,
        stateUrl: effectiveStateUrl,
        resumeSavedSession: false,
        restoreHomeArchive: false,
      });
    },
    [
      credentials.username,
      flashFeedback,
      hydrateFromOpfsAndBoot,
      initialIntent,
      runtimeConfig,
    ]
  );

  const handlePurgeAllCache = useCallback(
    async (options: {
      deletePcFolder: boolean;
      deleteDriveBackup: boolean;
    }) => {
      if (options.deletePcFolder) {
        await deleteWorkspaceSubdirOnPc(credentials.username);
        await unlinkPcFolder();
        setLinkedPcFolder(null);
      }
      if (options.deleteDriveBackup) {
        await deleteHomeArchiveFromDrive(credentials.username);
        setDriveState(loadGoogleDriveState());
        setDriveQuota(null);
      }
      if (controllerRef.current) {
        await controllerRef.current.destroy();
        controllerRef.current = null;
      }
      await opfsStorage.clearAllCachedAssets();
      clearStoredStorageChoice();
      saveUserPreferences({ sessionName: "" });
      setActiveStorageMode("browser");
      await refreshOfflineReadiness();
      bootMediaRef.current = null;
      setLastSavedAt(null);
      setStorageAlert(null);
      setStorageWriteLocked(false);
      setStorageFullModalOpen(false);
      setPcSyncFeedback(null);
      setDriveFeedback(null);
      setStatus("needs-image");
      setStatusDetail("Stockage local vidé. Rechargez ou téléchargez l'image Debian.");
      setSettingsOpen(false);
      broadcastAppSync("session-deleted");
      flashFeedback("Stockage local entièrement vidé");
    },
    [credentials.username, flashFeedback, refreshOfflineReadiness]
  );

  // Nettoyage propre de l'instance WASM lors du démontage de la page
  useEffect(() => {
    return () => {
      void controllerRef.current?.destroy();
      controllerRef.current = null;
    };
  }, []);

  const handleUserInput = useCallback(
    (data: string) => {
      controllerRef.current?.sendInput(data);
      // Ne rafraîchit Fichiers après Entrée QUE si la fenêtre Fichiers est réellement visible
      if (filesVisibleRef.current && (data.includes("\r") || data.includes("\n"))) {
        if (fsSyncTimerRef.current) {
          window.clearTimeout(fsSyncTimerRef.current);
        }
        fsSyncTimerRef.current = window.setTimeout(() => {
          setFilesRefreshToken((n) => n + 1);
        }, 400);
      }
    },
    []
  );

  const handleResize = useCallback((geometry: TerminalGeometry) => {
    controllerRef.current?.syncTerminalSize(geometry);
  }, []);

  const handleSelectLocalFiles = useCallback(
    async (diskFile: File, stateFile?: File) => {
      setStatus("downloading-assets");
      setStatusDetail(
        `Mise en cache OPFS de ${diskFile.name} pour utilisation hors-ligne...`
      );
      try {
        const [biosAssets, cachedDisk] = await Promise.all([
          opfsStorage.ensureBiosAssets(),
          opfsStorage.cacheLocalDiskImage(diskFile, (p) =>
            setDownloadProgress(p)
          ),
        ]);
        const stateBuffer = stateFile
          ? await opfsStorage.cacheLocalInitialState(stateFile)
          : undefined;
        await refreshOfflineReadiness();

        await startVM({
          hdaFile: cachedDisk.file,
          hdaSizeBytes: cachedDisk.file.size,
          stateBuffer,
          biosBuffer: biosAssets.biosBuffer,
          vgaBiosBuffer: biosAssets.vgaBiosBuffer,
          isSavedUserSession: false,
        });
      } catch (err) {
        setStatus("error");
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Impossible de lire le fichier local."
        );
      }
    },
    [refreshOfflineReadiness, startVM]
  );

  const handleSubmitCustomUrls = useCallback(
    async (imageUrl: string, stateUrl?: string) => {
      saveUserPreferences({
        customImageUrl: imageUrl,
        customStateUrl: stateUrl || "",
      });
      await hydrateFromOpfsAndBoot({
        imageUrl,
        stateUrl: stateUrl || "",
        resumeSavedSession: false,
      });
    },
    [hydrateFromOpfsAndBoot]
  );

  const handleRestart = useCallback(() => {
    // Redémarrage quasi instantané (~1-2s) si un snapshot post-initialisation propre est déjà en RAM
    if (controllerRef.current && status === "ready" && cleanBootStateRef.current) {
      terminalHandleRef.current?.reset();
      void controllerRef.current
        .restoreState(cleanBootStateRef.current)
        .then(() => {
          setTerminalWin((prev) => ({ ...prev, open: true, minimized: false }));
          setFocusedApp("terminal");
          flashFeedback("Machine Debian redémarrée à neuf");
          window.setTimeout(() => {
            terminalHandleRef.current?.fit();
            terminalHandleRef.current?.focus();
          }, 120);
        });
      return;
    }

    const effectiveImageUrl =
      initialIntent.customImageUrl || runtimeConfig.debianImageUrl;
    const effectiveStateUrl =
      initialIntent.customStateUrl || runtimeConfig.debianStateUrl;

    setBootLogs("");
    terminalHandleRef.current?.reset();

    // Si un snapshot rapide est configuré (ou en mémoire), redémarre proprement
    // depuis le snapshot en cache OPFS plutôt qu'un reboot BIOS/GRUB à froid.
    if (effectiveStateUrl || bootMediaRef.current?.stateBuffer) {
      void hydrateFromOpfsAndBoot({
        imageUrl: effectiveImageUrl,
        stateUrl: effectiveStateUrl,
        resumeSavedSession: false,
      });
      return;
    }

    if (controllerRef.current && status === "ready") {
      controllerRef.current.restart();
    } else if (bootMediaRef.current) {
      void startVM(bootMediaRef.current);
    }
  }, [
    flashFeedback,
    hydrateFromOpfsAndBoot,
    initialIntent.customImageUrl,
    initialIntent.customStateUrl,
    runtimeConfig.debianImageUrl,
    runtimeConfig.debianStateUrl,
    startVM,
    status,
  ]);

  const handleRetry = useCallback(() => {
    const effectiveImageUrl =
      initialIntent.customImageUrl || runtimeConfig.debianImageUrl;
    const effectiveStateUrl =
      initialIntent.customStateUrl || runtimeConfig.debianStateUrl;
    void hydrateFromOpfsAndBoot({
      imageUrl: effectiveImageUrl,
      stateUrl: effectiveStateUrl,
      resumeSavedSession: false,
    });
  }, [hydrateFromOpfsAndBoot, initialIntent, runtimeConfig]);

  const handleSendMobileKey = useCallback((seq: string) => {
    controllerRef.current?.sendInput(seq);
    terminalHandleRef.current?.focus();
  }, []);

  return (
    <div
      className="h-[100dvh] w-screen flex flex-col overflow-hidden bg-[var(--bg-primary)] text-[var(--text-primary)]"
      style={viewportHeight ? { height: `${viewportHeight}px` } : undefined}
    >
      {/* Barre supérieure compacte du terminal */}
      <header className="h-12 shrink-0 px-3 sm:px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => void handleReturnHome()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer shrink-0"
            title="Sauvegarder automatiquement et revenir à l'accueil"
          >
            {isSavingSession && isReturningHomeRef.current ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ArrowLeft className="w-4 h-4" />
            )}
            <span className="hidden sm:inline">Accueil</span>
          </button>

          <span className="text-[var(--border-strong)] select-none">/</span>

          {editingTopSessionName ? (
            <div className="flex items-center gap-1 min-w-0">
              <input
                type="text"
                autoFocus
                maxLength={48}
                value={draftTopSessionName}
                onChange={(e) => setDraftTopSessionName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setEditingTopSessionName(false);
                    void handleUpdateSessionName(draftTopSessionName);
                  } else if (e.key === "Escape") {
                    setEditingTopSessionName(false);
                  }
                }}
                aria-label="Renommer la session Debian"
                className="w-32 sm:w-48 rounded-md border border-[var(--accent-primary)] bg-[var(--bg-primary)] px-2 py-0.5 text-xs font-semibold focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  setEditingTopSessionName(false);
                  void handleUpdateSessionName(draftTopSessionName);
                }}
                className="p-1 rounded-md bg-[var(--accent-primary)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] cursor-pointer"
                title="Enregistrer le nom"
                aria-label="Enregistrer le nom"
              >
                <Check className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setEditingTopSessionName(false)}
                className="p-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                title="Annuler"
                aria-label="Annuler"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraftTopSessionName(sessionName);
                setEditingTopSessionName(true);
              }}
              className="inline-flex items-center gap-1.5 min-w-0 max-w-[160px] sm:max-w-[240px] rounded-md px-1.5 py-0.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              title="Cliquer pour renommer votre session Debian"
            >
              <span className="truncate">{sessionName}</span>
              <Pencil className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Badge statut : affiche uniquement "Mode local" lorsque la machine est hors-ligne */}
          {!isOnline && (
            <span
              className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
              title="Aucune connexion Internet détectée — mode local actif"
            >
              <WifiOff className="w-3.5 h-3.5 text-amber-500" />
              <span className="hidden md:inline">Mode local</span>
            </span>
          )}

          {/* Alerte discrète si un autre onglet SIMPLE VM tourne déjà sur le même appareil */}
          {otherTabActive && (
            <span
              className="hidden md:inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-500"
              title="Un autre onglet SIMPLE VM est déjà ouvert sur cet appareil : fermez-en un pour éviter les conflits de sauvegarde"
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              2ᵉ onglet détecté
            </span>
          )}

          {/* Bouton Installer l'application (PWA) si non encore installée */}
          {canInstallPwa && (
            <button
              type="button"
              onClick={() => void promptInstallPwa()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
              title="Installer SIMPLE VM comme application sur votre appareil"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Installer</span>
            </button>
          )}

          {/* Réactivation 1-clic du dossier PC après redémarrage navigateur (uniquement si mode Disque PC actif) */}
          {status === "ready" &&
            activeStorageMode === "pc-folder" &&
            linkedPcFolder &&
            !linkedPcFolder.granted && (
              <button
                type="button"
                onClick={() => void handleReactivatePcFolder()}
                disabled={pcSyncBusy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
                title={`Reconnecter l'enregistrement automatique dans ${linkedPcFolder.workspaceFolderName}`}
              >
                <FolderCheck className="w-3.5 h-3.5" />
                <span className="hidden md:inline">
                  Réactiver {linkedPcFolder.workspaceFolderName}
                </span>
              </button>
            )}

          <button
            type="button"
            onClick={handleRestart}
            disabled={status === "needs-image" || isShuttingDown}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] disabled:opacity-40 px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer"
            title="Redémarrer la machine Debian"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          {/* Éteindre proprement la machine (sauvegarde auto + arrêt VM + retour direct à l'accueil) */}
          <button
            type="button"
            onClick={() => void handlePowerOff()}
            disabled={isShuttingDown}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-500/10 hover:bg-red-500 hover:text-white text-red-500 disabled:opacity-40 px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
            title="Éteindre la machine (sauvegarde automatique puis retour à l'accueil)"
          >
            {isShuttingDown ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Power className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Éteindre</span>
          </button>

          <button
            type="button"
            onClick={() => setFeedbackOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer"
            title="Donner un avis, proposer une amélioration ou signaler un bug"
          >
            <MessageSquarePlus className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
            <span className="hidden lg:inline">Avis</span>
          </button>

          <ThemeToggleButton compact />

          {/* Accès Paramètres de secours uniquement en cas d'erreur/avant apparition du Dock */}
          {(status === "error" || status === "needs-image") && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
              title="Paramètres, Profil Debian à chaud & OPFS"
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Paramètres</span>
            </button>
          )}
        </div>
      </header>

      {/* Bureau graphique Debian personnalisé : fond d'écran clair/sombre + fenêtres flottantes/plein écran + Dock */}
      <main
        className={`relative flex-1 min-h-0 overflow-hidden bg-cover bg-center bg-no-repeat transition-[background-image,background-color] duration-300 ${
          theme === "dark" ? "bg-[#091933]" : "bg-[#dbeafe]"
        }`}
        style={{
          backgroundImage:
            theme === "dark"
              ? "url('/wallpapers/debian-dark.svg')"
              : "url('/wallpapers/debian-light.svg')",
        }}
      >
        {/* Fenêtre Terminal (montée en permanence pour ne jamais relancer la VM Debian) */}
        <DesktopWindow
          id="terminal"
          title={`${credentials.username}@${credentials.hostname}: ~`}
          open={status !== "ready" ? true : terminalWin.open}
          minimized={status !== "ready" ? false : terminalWin.minimized}
          maximized={status !== "ready" ? true : terminalWin.maximized}
          hideChrome={status !== "ready"}
          keepMountedWhenClosed
          appearance={terminalThemeMode}
          mobileDockClearance={!isVirtualKeyboardOpen}
          zIndex={status !== "ready" ? 30 : focusedApp === "terminal" ? 25 : 15}
          isFocused={focusedApp === "terminal"}
          initialBounds={{ x: 64, y: 24, width: 820, height: 480 }}
          minWidth={400}
          minHeight={260}
          onFocus={() => setFocusedApp("terminal")}
          onClose={() =>
            setTerminalWin((prev) => ({ ...prev, open: false }))
          }
          onMinimize={() =>
            setTerminalWin((prev) => ({ ...prev, minimized: true }))
          }
          onToggleMaximize={() =>
            setTerminalWin((prev) => ({
              ...prev,
              maximized: !prev.maximized,
            }))
          }
          onBoundsChange={() => terminalHandleRef.current?.fit()}
          titlebarCenter={
            <span
              className={`font-terminal text-xs font-medium truncate ${
                terminalThemeMode === "light"
                  ? "text-slate-700"
                  : "text-neutral-200"
              }`}
            >
              {credentials.username}@{credentials.hostname}: ~
            </span>
          }
          titlebarRight={
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleToggleTerminalTheme}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  terminalThemeMode === "light"
                    ? "hover:bg-slate-900/10 text-slate-700"
                    : "hover:bg-white/10 text-amber-300"
                }`}
                title={
                  terminalThemeMode === "dark"
                    ? "Passer le terminal en mode clair"
                    : "Passer le terminal en mode sombre"
                }
              >
                {terminalThemeMode === "dark" ? (
                  <Sun className="w-3.5 h-3.5" />
                ) : (
                  <Moon className="w-3.5 h-3.5" />
                )}
                <span className="hidden md:inline">
                  {terminalThemeMode === "dark" ? "Clair" : "Sombre"}
                </span>
              </button>
              <span
                className={`h-3.5 w-px mx-0.5 ${
                  terminalThemeMode === "light"
                    ? "bg-slate-300"
                    : "bg-white/15"
                }`}
              />
              <button
                type="button"
                onClick={() => handleZoomStep(-1)}
                className={`p-1 rounded transition-colors cursor-pointer ${
                  terminalThemeMode === "light"
                    ? "hover:bg-slate-900/10 text-slate-600 hover:text-slate-900"
                    : "hover:bg-white/10 text-neutral-300 hover:text-white"
                }`}
                title="Dézoomer le terminal (Ctrl -)"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleZoomStep("reset")}
                className={`px-1.5 py-0.5 rounded font-terminal text-[10px] transition-colors cursor-pointer ${
                  terminalThemeMode === "light"
                    ? "hover:bg-slate-900/10 text-slate-700 hover:text-slate-900"
                    : "hover:bg-white/10 text-neutral-300 hover:text-white"
                }`}
                title="Réinitialiser le zoom (Ctrl 0)"
              >
                {Math.round((terminalFontSize / 14) * 100)}%
              </button>
              <button
                type="button"
                onClick={() => handleZoomStep(1)}
                className={`p-1 rounded transition-colors cursor-pointer ${
                  terminalThemeMode === "light"
                    ? "hover:bg-slate-900/10 text-slate-600 hover:text-slate-900"
                    : "hover:bg-white/10 text-neutral-300 hover:text-white"
                }`}
                title="Zoomer le terminal (Ctrl +)"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <span
                className={`h-3.5 w-px mx-0.5 ${
                  terminalThemeMode === "light"
                    ? "bg-slate-300"
                    : "bg-white/15"
                }`}
              />
              <button
                type="button"
                onClick={() => {
                  focusFilesWindow();
                  void handleSyncFilesFromTerminal();
                }}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] transition-colors cursor-pointer ${
                  terminalThemeMode === "light"
                    ? "hover:bg-slate-900/10 text-sky-700 font-medium"
                    : "hover:bg-white/10 text-sky-300"
                }`}
                title="Ouvrir le gestionnaire de fichiers dans le dossier courant du terminal"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Fichiers</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setTerminalWin((prev) => ({
                    ...prev,
                    maximized: !prev.maximized,
                  }))
                }
                className={`p-1 rounded transition-colors cursor-pointer ${
                  terminalThemeMode === "light"
                    ? "hover:bg-slate-900/10 text-slate-600 hover:text-slate-900"
                    : "hover:bg-white/10 text-neutral-300 hover:text-white"
                }`}
                title={
                  terminalWin.maximized
                    ? "Passer en fenêtre flottante"
                    : "Plein écran"
                }
              >
                {terminalWin.maximized ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          }
        >
          <DebianTerminalView
            status={status}
            statusDetail={statusDetail}
            bootLogs={bootLogs}
            downloadProgress={downloadProgress}
            errorMessage={errorMessage}
            username={credentials.username}
            hostname={credentials.hostname}
            appTheme={theme}
            terminalThemeMode={terminalThemeMode}
            keepDebianClassicBg={keepDebianClassicBg}
            fontSize={terminalFontSize}
            onZoomStep={handleZoomStep}
            onTerminalMount={handleTerminalMount}
            onUserInput={handleUserInput}
            onResize={handleResize}
            onSelectLocalFiles={(disk, state) => {
              void handleSelectLocalFiles(disk, state);
            }}
            onSubmitCustomUrls={(img, st) => {
              void handleSubmitCustomUrls(img, st);
            }}
            onRetry={handleRetry}
          />
        </DesktopWindow>

        {status === "ready" && (
          <>
            {/* Fenêtre Gestionnaire de fichiers ("Fichiers") synchronisée avec Debian 12 */}
            <DesktopWindow
              id="files"
              title="Fichiers"
              open={filesWin.open}
              minimized={filesWin.minimized}
              maximized={filesWin.maximized}
              mobileDockClearance={!isVirtualKeyboardOpen}
              zIndex={focusedApp === "files" ? 25 : 15}
              isFocused={focusedApp === "files"}
              initialBounds={{ x: 110, y: 48, width: 840, height: 500 }}
              minWidth={500}
              minHeight={340}
              onFocus={() => {
                setFocusedApp("files");
                triggerFilesRefresh();
              }}
              onClose={() => setFilesWin((prev) => ({ ...prev, open: false }))}
              onMinimize={() =>
                setFilesWin((prev) => ({ ...prev, minimized: true }))
              }
              onToggleMaximize={() =>
                setFilesWin((prev) => ({
                  ...prev,
                  maximized: !prev.maximized,
                }))
              }
              titlebarCenter={
                <span className="text-xs font-semibold text-neutral-100 truncate">
                  Fichiers — {filesCurrentPath}
                </span>
              }
              titlebarRight={
                <button
                  type="button"
                  onClick={() =>
                    setFilesWin((prev) => ({
                      ...prev,
                      maximized: !prev.maximized,
                    }))
                  }
                  className="p-1 rounded hover:bg-white/10 text-neutral-300 hover:text-white transition-colors cursor-pointer"
                  title={
                    filesWin.maximized
                      ? "Passer en fenêtre flottante"
                      : "Plein écran"
                  }
                >
                  {filesWin.maximized ? (
                    <Minimize2 className="w-3.5 h-3.5" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5" />
                  )}
                </button>
              }
            >
              <DebianFileManager
                username={credentials.username}
                isVmReady={status === "ready"}
                isVisible={filesWin.open && !filesWin.minimized}
                currentPath={filesCurrentPath}
                refreshToken={filesRefreshToken}
                onNavigatePath={(next) => setFilesCurrentPath(next)}
                onListDirectory={(dir, hidden) =>
                  controllerRef.current?.listDirectory(dir, hidden) ??
                  Promise.resolve(null)
                }
                onReadFile={(p) =>
                  controllerRef.current?.readTextFile(p) ?? Promise.resolve("")
                }
                onWriteFile={(p, content) =>
                  controllerRef.current?.writeTextFile(
                    p,
                    content,
                    credentials.username
                  ) ?? Promise.resolve(false)
                }
                onCreateDirectory={(p) =>
                  controllerRef.current?.createDirectory(
                    p,
                    credentials.username
                  ) ?? Promise.resolve(false)
                }
                onCreateFile={(p) =>
                  controllerRef.current?.createFile(p, credentials.username) ??
                  Promise.resolve(false)
                }
                onRenamePath={(oldP, newP) =>
                  controllerRef.current?.renamePath(oldP, newP) ??
                  Promise.resolve(false)
                }
                onDeletePath={(target, permanent) =>
                  controllerRef.current?.deletePath(
                    target,
                    `/home/${credentials.username}/.local/share/Trash/files`,
                    permanent
                  ) ?? Promise.resolve(false)
                }
                onOpenInTerminal={handleOpenDirInTerminal}
                onSyncFromTerminal={handleSyncFilesFromTerminal}
                storageWriteLocked={storageWriteLocked}
                storageLockMessage={storageAlert?.title ?? null}
                onOpenStorageRecovery={() => setStorageFullModalOpen(true)}
              />
            </DesktopWindow>

            {/* Dock flottant centré en bas (masqué sur mobile pendant la saisie au clavier virtuel) */}
            {!isVirtualKeyboardOpen && (
            <div className="pointer-events-none absolute bottom-2 sm:bottom-3 inset-x-0 z-40 flex justify-center">
              <div
                className={`pointer-events-auto flex items-center gap-3 px-3.5 py-1.5 sm:py-2 rounded-2xl backdrop-blur-xl border shadow-[0_14px_40px_rgba(0,0,0,0.45)] ${
                  theme === "dark"
                    ? "bg-[#161a24]/80 border-white/15"
                    : "bg-slate-900/65 border-white/30"
                }`}
              >
                <button
                  type="button"
                  onClick={handleDockClickFiles}
                  className="group relative flex flex-col items-center cursor-pointer transition-transform duration-150 hover:-translate-y-1 hover:scale-110 active:scale-95"
                  title="Fichiers (Gestionnaire de fichiers Debian)"
                  aria-label="Ouvrir Fichiers"
                >
                  <DockFilesIcon className="w-10 h-10 sm:w-11 sm:h-11 drop-shadow-[0_4px_10px_rgba(0,0,0,0.5)]" />
                  <span
                    className={`mt-1 w-1.5 h-1.5 rounded-full transition-opacity ${
                      filesWin.open
                        ? focusedApp === "files" && !filesWin.minimized
                          ? "bg-sky-400 opacity-100"
                          : "bg-white/60 opacity-100"
                        : "opacity-0"
                    }`}
                  />
                </button>

                <button
                  type="button"
                  onClick={handleDockClickTerminal}
                  className="group relative flex flex-col items-center cursor-pointer transition-transform duration-150 hover:-translate-y-1 hover:scale-110 active:scale-95"
                  title="Terminal (Debian)"
                  aria-label="Ouvrir Terminal"
                >
                  <DockTerminalIcon className="w-10 h-10 sm:w-11 sm:h-11 drop-shadow-[0_4px_10px_rgba(0,0,0,0.5)]" />
                  <span
                    className={`mt-1 w-1.5 h-1.5 rounded-full transition-opacity ${
                      terminalWin.open
                        ? focusedApp === "terminal" && !terminalWin.minimized
                          ? "bg-sky-400 opacity-100"
                          : "bg-white/60 opacity-100"
                        : "opacity-0"
                    }`}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => setSettingsOpen((v) => !v)}
                  className="group relative flex flex-col items-center cursor-pointer transition-transform duration-150 hover:-translate-y-1 hover:scale-110 active:scale-95"
                  title="Paramètres (Profil Debian à chaud, OPFS & Sauvegarde)"
                  aria-label="Ouvrir Paramètres"
                >
                  <DockSettingsIcon className="w-10 h-10 sm:w-11 sm:h-11 drop-shadow-[0_4px_10px_rgba(0,0,0,0.5)]" />
                  <span
                    className={`mt-1 w-1.5 h-1.5 rounded-full transition-opacity ${
                      settingsOpen
                        ? "bg-sky-400 opacity-100"
                        : "opacity-0"
                    }`}
                  />
                </button>
              </div>
            </div>
            )}
          </>
        )}
      </main>

      {/* Barre de touches Linux rapides pour téléphone (juste au-dessus du clavier virtuel) */}
      {status === "ready" && terminalWin.open && !terminalWin.minimized && focusedApp === "terminal" && (
        <div
          className="md:hidden shrink-0 px-2 py-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] flex items-center gap-1.5 overflow-x-auto select-none"
          onMouseDown={(e) => e.preventDefault()}
        >
          {[
            { label: "Tab", seq: "\t" },
            { label: "Ctrl+C", seq: "\x03" },
            { label: "↑", seq: "\x1b[A" },
            { label: "↓", seq: "\x1b[B" },
            { label: "/", seq: "/" },
            { label: "-", seq: "-" },
            { label: "~", seq: "~" },
            { label: "|", seq: "|" },
            { label: "Esc", seq: "\x1b" },
          ].map((item) => (
            <button
              key={item.label}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleSendMobileKey(item.seq)}
              className="shrink-0 px-2.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] active:bg-[var(--accent-primary)] active:text-white font-terminal text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Barre inférieure desktop : raccourcis, auto-save & COOP/COEP (masquée sur mobile clavier ouvert) */}
      {!isVirtualKeyboardOpen && (
      <footer className="h-7 shrink-0 px-3 sm:px-4 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[11px] text-[var(--text-muted)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 truncate">
          <span>
            <kbd className="px-1 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px]">
              Ctrl+C
            </kbd>{" "}
            Copier si sélection / SIGINT
          </span>
          <span className="hidden sm:inline">·</span>
          <span className="hidden sm:inline">
            <kbd className="px-1 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px]">
              Ctrl+V
            </kbd>{" "}
            Coller
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {storageAlert ? (
            <button
              type="button"
              onClick={() => {
                if (
                  storageAlert.code === "BROWSER_FULL" ||
                  storageAlert.code === "DRIVE_FULL" ||
                  storageAlert.code === "DISK_FULL"
                ) {
                  setStorageFullModalOpen(true);
                } else {
                  setSettingsOpen(true);
                }
              }}
              className={`inline-flex items-center gap-1 font-semibold cursor-pointer hover:underline ${
                storageAlert.level === "error"
                  ? "text-red-500"
                  : "text-amber-500"
              }`}
              title={storageAlert.message}
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              {storageAlert.title}
            </button>
          ) : actionFeedback ? (
            <span className="inline-flex items-center gap-1 text-emerald-500 font-medium">
              <CheckCircle2 className="w-3 h-3" />
              {actionFeedback}
            </span>
          ) : lastSavedAt ? (
            <span className="hidden sm:inline text-emerald-500/90">
              Auto-save OPFS : {formatClockTime(lastSavedAt)}
            </span>
          ) : null}

          <span className="hidden md:inline-flex items-center gap-1 font-terminal">
            <ShieldCheck className="w-3 h-3 text-emerald-500" />
            {isCrossOriginIsolated ? "SAB" : "WASM"} · {runtimeConfig.memoryMb}{" "}
            Mo
          </span>
        </div>
      </footer>
      )}

      {/* Panneau latéral Paramètres (sans fermer ni interrompre le terminal) */}
      <SettingsDrawer
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          terminalHandleRef.current?.focus();
        }}
        vmStatus={status}
        currentSessionName={sessionName}
        currentUsername={credentials.username}
        currentHostname={credentials.hostname}
        currentRelayUrl={relayUrl}
        currentRelayType={relayType}
        lastSavedAt={lastSavedAt}
        isSavingSession={isSavingSession}
        onUpdateSessionName={handleUpdateSessionName}
        onHotUpdateUsername={handleHotUpdateUsername}
        onHotUpdateHostname={handleHotUpdateHostname}
        onHotUpdatePasswords={handleHotUpdatePasswords}
        onSaveRelayConfig={handleSaveRelayConfig}
        onSaveSession={() => handleSaveSession(false)}
        activeStorageMode={activeStorageMode}
        driveConfigured={driveConfigured}
        driveEmail={driveState?.email ?? null}
        driveNeedsReconnect={Boolean(driveState?.needsReconnect)}
        driveLastSyncedAt={driveState?.lastSyncedAt ?? null}
        driveQuota={driveQuota}
        driveBusy={driveBusy}
        driveFeedback={driveFeedback}
        onConnectDrive={() => handleConnectDrive(false)}
        onSwitchDriveAccount={() => handleConnectDrive(true)}
        onDisconnectDrive={handleDisconnectDrive}
        pcSyncSupported={pcSyncSupported}
        linkedPcFolderLabel={
          linkedPcFolder
            ? `${linkedPcFolder.parentName}/${linkedPcFolder.workspaceFolderName}`
            : null
        }
        linkedPcWorkspaceName={linkedPcFolder?.workspaceFolderName ?? null}
        linkedPcFolderGranted={Boolean(linkedPcFolder?.granted)}
        pcSyncBusy={pcSyncBusy}
        pcSyncFeedback={pcSyncFeedback}
        onLinkPcFolder={handleLinkPcFolder}
        onReactivatePcFolder={handleReactivatePcFolder}
        onUnlinkPcFolder={handleUnlinkPcFolder}
        onSwitchToBrowserOnly={handleSwitchToBrowserOnly}
        storageAlert={storageAlert}
        browserUsageBytes={browserUsageBytes}
        browserQuotaBytes={browserQuotaBytes}
        onDismissStorageAlert={() => setStorageAlert(null)}
        onResetMachine={handleResetMachine}
        onPurgeAllCache={handlePurgeAllCache}
      />

      {/* Annonce unique de mise à jour du stockage durable + proposition Google Drive / dossier PC */}
      <StorageUpdateModal
        username={credentials.username}
        returnPath="/terminal"
        alreadyLinkedFolder={linkedPcFolder}
        alreadyConnectedDrive={driveState}
        onLinkedFolder={(info) => {
          saveStoredStorageChoice("pc-folder");
          setActiveStorageMode("pc-folder");
          setLinkedPcFolder(info);
          void hydrateAndSyncPcFolder(info, true);
        }}
        onConnectedDrive={(conn) => {
          saveStoredStorageChoice("google-drive");
          setActiveStorageMode("google-drive");
          void syncAfterDriveConnected(conn);
        }}
      />

      {/* Modale dédiée en cas de stockage plein (verrouillage /home RO + bascule 1 clic Drive / PC / Libérer) */}
      <StorageFullModal
        open={storageFullModalOpen}
        alert={storageAlert}
        driveConfigured={driveConfigured}
        driveEmail={driveState?.email ?? null}
        pcSyncSupported={pcSyncSupported}
        linkedPcFolderLabel={
          linkedPcFolder
            ? `${linkedPcFolder.parentName}/${linkedPcFolder.workspaceFolderName}`
            : null
        }
        driveBusy={driveBusy}
        pcSyncBusy={pcSyncBusy}
        onChooseDrive={handleConnectDrive}
        onChoosePcFolder={
          linkedPcFolder && storageAlert?.code !== "DISK_FULL"
            ? handleReactivatePcFolder
            : handleLinkPcFolder
        }
        onChooseBrowser={handleSwitchToBrowserOnly}
        onUnlockToFreeSpace={async () => {
          await applyStorageLockState(false);
          flashFeedback(
            "Déverrouillé temporairement : supprimez vos gros fichiers puis cliquez sur Sauvegarder"
          );
        }}
        onRetrySave={async () => {
          await handleSaveSession(false);
        }}
      />

      {/* Modale d'envoi d'avis / signalement de bug vers le tableau de bord Admin */}
      <FeedbackModal
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        defaultAuthor={credentials.username}
        pagePath="/terminal"
      />
    </div>
  );
}
