"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FolderOpen,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Sun,
  Upload,
  Wifi,
  WifiOff,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { getVMRuntimeConfig } from "@/lib/config";
import {
  CURRENT_SESSION_VERSION,
  opfsStorage,
} from "@/lib/storage/opfs-storage";
import {
  createSessionExportBlob,
  parseImportedSessionFile,
  triggerBrowserDownload,
} from "@/lib/storage/session-portability";
import {
  ensurePcFolderPermission,
  getLinkedPcFolder,
  isPcFolderSyncSupported,
  packPcFolderToTar,
  pickAndLinkPcFolder,
  unlinkPcFolder,
  writeTarToPcFolder,
  type LinkedPcFolderInfo,
} from "@/lib/storage/pc-folder-sync";
import { checkRelayConnectivity } from "@/lib/vm/relay-health";
import { V86DebianController } from "@/lib/vm/v86-controller";
import {
  loadLaunchIntent,
  saveLaunchIntent,
  saveUserPreferences,
} from "@/lib/vm/session-intent";
import { usePwa } from "@/components/pwa/PwaContext";
import { useTheme } from "@/components/theme/ThemeContext";
import { ThemeToggleButton } from "@/components/theme/ThemeToggleButton";
import { SettingsDrawer } from "@/components/settings/SettingsDrawer";
import type {
  AssetDownloadProgress,
  ConnectivityStatus,
  HotUpdateResult,
  NetworkRelayType,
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
    isOfflineReady,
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
  const isReturningHomeRef = useRef(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const importHomeInputRef = useRef<HTMLInputElement | null>(null);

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
  const [connectivity, setConnectivity] =
    useState<ConnectivityStatus>("checking");
  const [relayReason, setRelayReason] = useState("Vérification réseau...");
  const [isCrossOriginIsolated, setIsCrossOriginIsolated] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [isSavingSession, setIsSavingSession] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [pcSyncSupported, setPcSyncSupported] = useState(false);
  const [linkedPcFolder, setLinkedPcFolder] = useState<LinkedPcFolderInfo | null>(
    null
  );
  const [pcSyncBusy, setPcSyncBusy] = useState(false);
  const [pcSyncFeedback, setPcSyncFeedback] = useState<string | null>(null);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  const [isVirtualKeyboardOpen, setIsVirtualKeyboardOpen] = useState(false);

  // Détecte le support File System Access API et recharge un éventuel dossier PC lié
  useEffect(() => {
    const supported = isPcFolderSyncSupported();
    setPcSyncSupported(supported);
    if (supported) {
      void getLinkedPcFolder().then((info) => {
        if (info) setLinkedPcFolder(info);
      });
    }
  }, []);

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

  // État du bureau graphique (fenêtres flottantes/plein écran, Dock, zoom & synchro Fichiers)
  const [terminalWin, setTerminalWin] = useState({
    open: true,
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

  // Vérification non-bloquante de la connectivité et du relais WebSocket
  useEffect(() => {
    let cancelled = false;
    const probe = async () => {
      if (!isOnline) {
        if (!cancelled) {
          setConnectivity("offline-ready");
          setRelayReason(
            isOfflineReady
              ? "Mode avion / hors-ligne actif (cache OPFS prêt)"
              : "Navigateur hors-ligne"
          );
        }
        return;
      }

      if (!relayUrl) {
        if (!cancelled) {
          setConnectivity(isOfflineReady ? "offline-ready" : "online-no-relay");
          setRelayReason(
            isOfflineReady
              ? "Prêt hors-ligne (aucun relais réseau configuré)"
              : "Aucun relais réseau configuré"
          );
        }
        return;
      }

      setConnectivity("checking");
      const result = await checkRelayConnectivity(relayUrl, relayType);
      if (cancelled) return;

      if (result.reachable) {
        setConnectivity("online-relay-active");
        setRelayReason(
          result.latencyMs !== null
            ? `Relais actif (${result.latencyMs} ms)`
            : "Relais actif"
        );
      } else {
        setConnectivity(isOfflineReady ? "offline-ready" : "online-no-relay");
        setRelayReason(result.reason);
      }
    };

    void probe();
    return () => {
      cancelled = true;
    };
  }, [isOnline, isOfflineReady, relayType, relayUrl]);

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

        // Restaure automatiquement l'archive /home sauvegardée dans OPFS (fichiers + .bash_history)
        // lors d'une mise à jour forcée ou reprise, sauf si l'utilisateur a explicitement réinitialisé.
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

  // Sauvegarde manuelle & automatique de /home (.tar.gz) + état mémoire v86 dans OPFS
  const handleSaveSession = useCallback(
    async (silent = false) => {
      if (!controllerRef.current || status !== "ready" || isSavingSession) {
        return;
      }
      setIsSavingSession(true);
      try {
        // 1. Sauvegarde durable et portable de /home/<user> (.tar.gz) dans OPFS (survit aux updates Debian)
        const homeArchive = await controllerRef.current
          .exportHomeArchive(credentials.username, true)
          .catch(() => null);
        if (homeArchive && homeArchive.byteLength > 0) {
          await opfsStorage.saveUserHomeArchive(homeArchive, {
            username: credentials.username,
            hostname: credentials.hostname,
          });
        }

        // 2. Sauvegarde de l'état mémoire complet v86 pour reprise instantanée en 1 clic
        const stateBuffer = await controllerRef.current.saveState();
        if (!cleanBootStateRef.current && !bootMediaRef.current?.isSavedUserSession) {
          cleanBootStateRef.current = stateBuffer;
        }
        const meta = await opfsStorage.saveUserSession(stateBuffer, {
          username: credentials.username,
          hostname: credentials.hostname,
          imageSha256: runtimeConfig.debianImageSha256,
        });
        saveLaunchIntent({
          credentials,
          resumeSavedSession: true,
        });
        setLastSavedAt(meta.updatedAt);

        // 3. Si un dossier réel du PC est déjà lié avec permission accordée, synchronise en silence sur sauvegarde manuelle
        if (!silent && linkedPcFolder?.granted) {
          const tarBuf = await controllerRef.current
            .exportHomeArchive(credentials.username, false)
            .catch(() => null);
          if (tarBuf) {
            await writeTarToPcFolder(tarBuf, linkedPcFolder.handle).catch(
              () => undefined
            );
          }
        }

        if (!silent) {
          flashFeedback(
            linkedPcFolder?.granted
              ? `Session & /home sauvegardés (OPFS + dossier PC « ${linkedPcFolder.name} »)`
              : "Session & fichiers /home sauvegardés dans OPFS"
          );
        }
      } catch (err) {
        if (!silent) {
          flashFeedback(
            err instanceof Error
              ? `Erreur sauvegarde : ${err.message}`
              : "Échec de la sauvegarde OPFS"
          );
        }
      } finally {
        setIsSavingSession(false);
      }
    },
    [
      credentials,
      flashFeedback,
      isSavingSession,
      linkedPcFolder,
      runtimeConfig.debianImageSha256,
      status,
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

  // Export léger de /home/<user> au format .tar.gz (portable PC <-> téléphone)
  const handleExportHomeFiles = useCallback(async () => {
    if (!controllerRef.current || status !== "ready") return;
    setIsSavingSession(true);
    try {
      const archive = await controllerRef.current.exportHomeArchive(
        credentials.username,
        true
      );
      if (!archive || archive.byteLength === 0) {
        throw new Error("Impossible d'empaqueter le répertoire personnel.");
      }
      await opfsStorage.saveUserHomeArchive(archive, {
        username: credentials.username,
        hostname: credentials.hostname,
      });
      const dateStamp = new Date().toISOString().slice(0, 10);
      const safeUser = credentials.username.replace(/[^a-zA-Z0-9_-]/g, "_");
      const filename = `simple-vm-home-${safeUser}-${dateStamp}.tar.gz`;
      triggerBrowserDownload(
        new Blob([archive], { type: "application/gzip" }),
        filename
      );
      flashFeedback(`Fichiers /home exportés (${filename})`);
    } catch (err) {
      flashFeedback(
        err instanceof Error
          ? `Erreur export /home : ${err.message}`
          : "Impossible d'exporter /home"
      );
    } finally {
      setIsSavingSession(false);
    }
  }, [credentials.hostname, credentials.username, flashFeedback, status]);

  // Import à chaud d'une archive .tar.gz / .tar dans /home/<user> (sans redémarrer Debian)
  const handleImportHomeFiles = useCallback(
    async (file: File) => {
      if (!controllerRef.current || status !== "ready") return;
      setIsSavingSession(true);
      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const isGzip =
          bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
        const ok = await controllerRef.current.importHomeArchive(
          credentials.username,
          buffer,
          isGzip
        );
        if (!ok) {
          throw new Error("Archive invalide ou extraction échouée dans Debian.");
        }
        // Sauvegarde immédiatement le nouvel état /home dans OPFS
        const freshArchive = await controllerRef.current
          .exportHomeArchive(credentials.username, true)
          .catch(() => null);
        if (freshArchive) {
          await opfsStorage.saveUserHomeArchive(freshArchive, {
            username: credentials.username,
            hostname: credentials.hostname,
          });
        }
        triggerFilesRefresh();
        flashFeedback(`Fichiers importés dans /home/${credentials.username}`);
      } catch (err) {
        flashFeedback(
          err instanceof Error
            ? `Erreur import /home : ${err.message}`
            : "Impossible d'importer l'archive /home"
        );
      } finally {
        setIsSavingSession(false);
      }
    },
    [
      credentials.hostname,
      credentials.username,
      flashFeedback,
      status,
      triggerFilesRefresh,
    ]
  );

  // Liaison & synchronisation bidirectionnelle avec un vrai dossier local du PC
  const handleLinkPcFolder = useCallback(async () => {
    setPcSyncBusy(true);
    setPcSyncFeedback(null);
    try {
      const info = await pickAndLinkPcFolder();
      if (!info) return;
      setLinkedPcFolder(info);
      setPcSyncFeedback(`Dossier « ${info.name} » lié avec succès.`);
      flashFeedback(`Dossier PC « ${info.name} » lié`);
    } catch (err) {
      setPcSyncFeedback(
        err instanceof Error ? err.message : "Impossible de lier ce dossier."
      );
    } finally {
      setPcSyncBusy(false);
    }
  }, [flashFeedback]);

  const handleSyncToPcFolder = useCallback(async () => {
    if (!controllerRef.current || status !== "ready" || !linkedPcFolder) return;
    setPcSyncBusy(true);
    setPcSyncFeedback(null);
    try {
      const granted = await ensurePcFolderPermission(
        linkedPcFolder.handle,
        "readwrite",
        true
      );
      if (!granted) {
        setPcSyncFeedback("Autorisation d'écriture refusée par le navigateur.");
        return;
      }
      setLinkedPcFolder((prev) => (prev ? { ...prev, granted: true } : null));
      const tarBuf = await controllerRef.current.exportHomeArchive(
        credentials.username,
        false
      );
      if (!tarBuf) {
        throw new Error("Impossible de lire /home depuis Debian.");
      }
      const res = await writeTarToPcFolder(tarBuf, linkedPcFolder.handle);
      const msg = `${res.filesWritten} fichier(s) copié(s) vers « ${linkedPcFolder.name} »`;
      setPcSyncFeedback(msg);
      flashFeedback(msg);
    } catch (err) {
      setPcSyncFeedback(
        err instanceof Error
          ? `Erreur synchro PC : ${err.message}`
          : "Échec de la synchronisation vers le PC."
      );
    } finally {
      setPcSyncBusy(false);
    }
  }, [credentials.username, flashFeedback, linkedPcFolder, status]);

  const handleImportFromPcFolder = useCallback(async () => {
    if (!controllerRef.current || status !== "ready" || !linkedPcFolder) return;
    setPcSyncBusy(true);
    setPcSyncFeedback(null);
    try {
      const granted = await ensurePcFolderPermission(
        linkedPcFolder.handle,
        "read",
        true
      );
      if (!granted) {
        setPcSyncFeedback("Autorisation de lecture refusée par le navigateur.");
        return;
      }
      const packed = await packPcFolderToTar(linkedPcFolder.handle);
      if (packed.filesPacked === 0) {
        setPcSyncFeedback(`Le dossier « ${linkedPcFolder.name} » est vide.`);
        return;
      }
      const ok = await controllerRef.current.importHomeArchive(
        credentials.username,
        packed.tarBuffer,
        false
      );
      if (!ok) {
        throw new Error("Échec de l'importation dans /home Debian.");
      }
      const freshArchive = await controllerRef.current
        .exportHomeArchive(credentials.username, true)
        .catch(() => null);
      if (freshArchive) {
        await opfsStorage.saveUserHomeArchive(freshArchive, {
          username: credentials.username,
          hostname: credentials.hostname,
        });
      }
      triggerFilesRefresh();
      const msg = `${packed.filesPacked} fichier(s) importé(s) depuis « ${linkedPcFolder.name} »`;
      setPcSyncFeedback(msg);
      flashFeedback(msg);
    } catch (err) {
      setPcSyncFeedback(
        err instanceof Error
          ? `Erreur import PC : ${err.message}`
          : "Échec de l'import depuis le PC."
      );
    } finally {
      setPcSyncBusy(false);
    }
  }, [
    credentials.hostname,
    credentials.username,
    flashFeedback,
    linkedPcFolder,
    status,
    triggerFilesRefresh,
  ]);

  const handleUnlinkPcFolder = useCallback(async () => {
    await unlinkPcFolder();
    setLinkedPcFolder(null);
    setPcSyncFeedback("Dossier PC délié.");
    flashFeedback("Dossier PC délié");
  }, [flashFeedback]);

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
        await handleSaveSession(true);
      }
    } finally {
      isReturningHomeRef.current = false;
      router.push("/");
    }
  }, [handleSaveSession, router, status]);

  const handleExportSession = useCallback(async () => {
    if (!controllerRef.current || status !== "ready") return;
    setIsSavingSession(true);
    try {
      const stateBuffer = await controllerRef.current.saveState();
      const { blob, filename } = await createSessionExportBlob(stateBuffer, {
        username: credentials.username,
        hostname: credentials.hostname,
      });
      triggerBrowserDownload(blob, filename);
      flashFeedback(`Session exportée (${filename})`);
    } catch (err) {
      flashFeedback(
        err instanceof Error
          ? `Erreur export : ${err.message}`
          : "Impossible d'exporter la session"
      );
    } finally {
      setIsSavingSession(false);
    }
  }, [credentials.hostname, credentials.username, flashFeedback, status]);

  const handleImportSessionFile = useCallback(
    async (file: File) => {
      try {
        setIsSavingSession(true);
        const parsed = await parseImportedSessionFile(file, {
          username: credentials.username,
          hostname: credentials.hostname,
        });
        await opfsStorage.saveUserSession(parsed.stateBuffer, {
          username: parsed.metadata.username,
          hostname: parsed.metadata.hostname,
          imageSha256: runtimeConfig.debianImageSha256,
        });
        setLastSavedAt(parsed.metadata.updatedAt);

        const nextCreds = {
          ...credentials,
          username: parsed.metadata.username,
          hostname: parsed.metadata.hostname,
        };
        setCredentials(nextCreds);

        if (controllerRef.current && status === "ready") {
          await controllerRef.current.restoreState(parsed.stateBuffer);
          flashFeedback("Session importée et restaurée à chaud");
        } else if (
          bootMediaRef.current?.hdaFile ||
          bootMediaRef.current?.hdaBuffer ||
          bootMediaRef.current?.hdaUrl
        ) {
          await startVM(
            {
              ...bootMediaRef.current,
              stateBuffer: parsed.stateBuffer,
              isSavedUserSession: true,
            },
            nextCreds
          );
          flashFeedback("Session importée et démarrée");
        } else {
          flashFeedback(
            "Session enregistrée dans OPFS (chargez l'image disque Debian pour la démarrer)"
          );
        }
      } catch (err) {
        flashFeedback(
          err instanceof Error
            ? `Import impossible : ${err.message}`
            : "Fichier de session invalide"
        );
      } finally {
        setIsSavingSession(false);
      }
    },
    [credentials, flashFeedback, startVM, status]
  );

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
        flashFeedback(`Utilisateur renommé : ${nextUsername}`);
      }
      return res;
    },
    [credentials.username, flashFeedback]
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

  const handleResetMachine = useCallback(async () => {
    await Promise.all([
      opfsStorage.clearSavedSession(),
      opfsStorage.clearUserHomeArchive(),
    ]);
    setLastSavedAt(null);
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
  }, [flashFeedback, hydrateFromOpfsAndBoot, initialIntent, runtimeConfig]);

  const handlePurgeAllCache = useCallback(async () => {
    if (controllerRef.current) {
      await controllerRef.current.destroy();
      controllerRef.current = null;
    }
    await opfsStorage.clearAllCachedAssets();
    await refreshOfflineReadiness();
    bootMediaRef.current = null;
    setLastSavedAt(null);
    setStatus("needs-image");
    setStatusDetail("Cache OPFS vidé. Rechargez ou téléchargez l'image Debian.");
    setSettingsOpen(false);
    flashFeedback("Cache OPFS entièrement vidé");
  }, [flashFeedback, refreshOfflineReadiness]);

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

  const handleSyncSize = useCallback(() => {
    const geom = terminalHandleRef.current?.getGeometry();
    if (geom) {
      controllerRef.current?.syncTerminalSize(geom);
      controllerRef.current?.sendInput("\x0c");
      terminalHandleRef.current?.focus();
    }
  }, []);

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
      {/* Input caché pour l'import de session (.mt-session / .state) */}
      <input
        ref={importInputRef}
        type="file"
        accept=".mt-session,.state,.bin"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void handleImportSessionFile(file);
        }}
      />

      {/* Input caché pour l'import léger de fichiers /home (.tar.gz / .tgz / .tar) */}
      <input
        ref={importHomeInputRef}
        type="file"
        accept=".tar.gz,.tgz,.tar,application/gzip,application/x-tar"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void handleImportHomeFiles(file);
        }}
      />

      {/* Barre supérieure compacte du terminal */}
      <header className="h-12 shrink-0 px-3 sm:px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => void handleReturnHome()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            title="Sauvegarder automatiquement et revenir à l'accueil"
          >
            {isSavingSession && isReturningHomeRef.current ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ArrowLeft className="w-4 h-4" />
            )}
            <span className="hidden sm:inline">Accueil</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Badge statut : "Mode local" uniquement si hors-ligne, "En ligne (Relais actif)" si relais connecté */}
          {(!isOnline || connectivity === "online-relay-active") && (
            <span
              className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
              title={
                !isOnline
                  ? "Aucune connexion Internet détectée — mode local actif"
                  : relayReason
              }
            >
              {!isOnline ? (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-amber-500" />
                  <span className="hidden md:inline">Mode local</span>
                </>
              ) : (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-500" />
                  <span className="hidden md:inline">En ligne (Relais actif)</span>
                </>
              )}
            </span>
          )}

          {/* Bouton Installer PWA si éligible */}
          {canInstallPwa && (
            <button
              type="button"
              onClick={() => void promptInstallPwa()}
              className="hidden xl:inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
            >
              Installer PWA
            </button>
          )}

          {/* Sauvegarder dans OPFS */}
          <button
            type="button"
            onClick={() => void handleSaveSession(false)}
            disabled={status !== "ready" || isSavingSession}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] disabled:opacity-40 px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer"
            title="Enregistrer l'état mémoire Debian dans OPFS"
          >
            {isSavingSession ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span className="hidden lg:inline">Sauvegarder</span>
          </button>

          {/* Exporter / Importer rapides */}
          <button
            type="button"
            onClick={() => void handleExportSession()}
            disabled={status !== "ready" || isSavingSession}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] disabled:opacity-40 px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer"
            title="Exporter la session (.mt-session)"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            disabled={isSavingSession}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] disabled:opacity-40 px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer"
            title="Importer une session (.mt-session ou .state)"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleSyncSize}
            disabled={status !== "ready"}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] disabled:opacity-40 px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer"
            title="Synchroniser la taille du terminal (stty) et rafraîchir (Ctrl+L)"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleRestart}
            disabled={status === "needs-image"}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] disabled:opacity-40 px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer"
            title="Redémarrer la machine Debian"
          >
            <RotateCcw className="w-3.5 h-3.5" />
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
          {actionFeedback ? (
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
        currentUsername={credentials.username}
        currentHostname={credentials.hostname}
        currentRelayUrl={relayUrl}
        currentRelayType={relayType}
        lastSavedAt={lastSavedAt}
        isSavingSession={isSavingSession}
        onHotUpdateUsername={handleHotUpdateUsername}
        onHotUpdateHostname={handleHotUpdateHostname}
        onHotUpdatePasswords={handleHotUpdatePasswords}
        onSaveRelayConfig={handleSaveRelayConfig}
        onSaveSession={() => handleSaveSession(false)}
        onExportSession={handleExportSession}
        onTriggerImportSession={() => importInputRef.current?.click()}
        onExportHomeFiles={handleExportHomeFiles}
        onTriggerImportHomeFiles={() => importHomeInputRef.current?.click()}
        pcSyncSupported={pcSyncSupported}
        linkedPcFolderName={linkedPcFolder?.name ?? null}
        pcSyncBusy={pcSyncBusy}
        pcSyncFeedback={pcSyncFeedback}
        onLinkPcFolder={handleLinkPcFolder}
        onSyncToPcFolder={handleSyncToPcFolder}
        onImportFromPcFolder={handleImportFromPcFolder}
        onUnlinkPcFolder={handleUnlinkPcFolder}
        onResetMachine={handleResetMachine}
        onPurgeAllCache={handlePurgeAllCache}
      />
    </div>
  );
}
