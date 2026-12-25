"use client";

import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Cpu,
  FolderOpen,
  Globe,
  Loader2,
  Terminal as TerminalIcon,
} from "lucide-react";
import type {
  AppThemeMode,
  AssetDownloadProgress,
  TerminalGeometry,
  VMLifecycleStatus,
} from "@/types/vm";
import { resolveXtermTheme } from "./terminal-themes";

export interface DebianTerminalViewHandle {
  write: (text: string) => void;
  reset: () => void;
  focus: () => void;
  fit: () => void;
  getGeometry: () => TerminalGeometry;
}

interface DebianTerminalViewProps {
  status: VMLifecycleStatus;
  statusDetail: string;
  bootLogs: string;
  downloadProgress: AssetDownloadProgress | null;
  errorMessage: string | null;
  username: string;
  hostname: string;
  appTheme: AppThemeMode;
  terminalThemeMode?: AppThemeMode;
  keepDebianClassicBg: boolean;
  fontSize?: number;
  onZoomStep?: (delta: number | "reset") => void;
  onTerminalMount: (handle: DebianTerminalViewHandle) => void;
  onUserInput: (data: string) => void;
  onResize: (geometry: TerminalGeometry) => void;
  onSelectLocalFiles: (diskFile: File, stateFile?: File) => void;
  onSubmitCustomUrls: (imageUrl: string, stateUrl?: string) => void;
  onRetry: () => void;
}

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export function DebianTerminalView({
  status,
  statusDetail,
  bootLogs,
  downloadProgress,
  errorMessage,
  username,
  hostname,
  appTheme,
  terminalThemeMode,
  keepDebianClassicBg,
  fontSize = 14,
  onZoomStep,
  onTerminalMount,
  onUserInput,
  onResize,
  onSelectLocalFiles,
  onSubmitCustomUrls,
  onRetry,
}: DebianTerminalViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const onUserInputRef = useRef(onUserInput);
  const onResizeRef = useRef(onResize);
  const onTerminalMountRef = useRef(onTerminalMount);
  const onZoomStepRef = useRef(onZoomStep);

  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);
  const [showBootLogs, setShowBootLogs] = useState(false);

  // Formulaire de chargement local / URL CDN si aucune image n'est encore configurée
  const [localDiskFile, setLocalDiskFile] = useState<File | null>(null);
  const [localStateFile, setLocalStateFile] = useState<File | null>(null);
  const [customImageUrl, setCustomImageUrl] = useState("");
  const [customStateUrl, setCustomStateUrl] = useState("");

  useEffect(() => {
    onUserInputRef.current = onUserInput;
  }, [onUserInput]);

  useEffect(() => {
    onResizeRef.current = onResize;
  }, [onResize]);

  useEffect(() => {
    onTerminalMountRef.current = onTerminalMount;
  }, [onTerminalMount]);

  useEffect(() => {
    onZoomStepRef.current = onZoomStep;
  }, [onZoomStep]);

  const showToast = (msg: string) => {
    setClipboardNotice(msg);
    window.setTimeout(() => {
      setClipboardNotice((current) => (current === msg ? null : current));
    }, 1500);
  };

  const effectiveTheme = terminalThemeMode
    ? resolveXtermTheme(terminalThemeMode, terminalThemeMode === "dark")
    : resolveXtermTheme(appTheme, keepDebianClassicBg);

  // Initialisation unique de xterm.js + FitAddon + WebLinksAddon + raccourcis intelligents
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const terminal = new Terminal({
      cursorBlink: true,
      cursorStyle: "block",
      convertEol: false,
      scrollback: 5000,
      fontSize: 14,
      lineHeight: 1.25,
      // Noms réels de polices (jamais de CSS var() dans xterm.js afin que la largeur des cellules soit exacte au pixel près)
      fontFamily:
        '"JetBrains Mono", "DejaVu Sans Mono", "Ubuntu Mono", "Cascadia Mono", Consolas, Menlo, Monaco, monospace',
      theme: effectiveTheme,
      allowProposedApi: false,
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon();
    terminal.loadAddon(fitAddon);
    terminal.loadAddon(webLinksAddon);

    terminal.open(container);
    fitAddon.fit();

    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;

    // Raccourcis intelligents :
    // - Ctrl+C copie UNIQUEMENT si du texte est sélectionné (sinon envoie SIGINT \x03)
    // - Ctrl+V colle par défaut depuis le presse-papiers
    // - Ctrl+Shift+C / Ctrl+Shift+V également supportés (standard Linux)
    terminal.attachCustomKeyEventHandler((event: KeyboardEvent) => {
      if (event.type !== "keydown") return true;

      const key = event.key.toLowerCase();
      const isCtrlOrMeta = event.ctrlKey || event.metaKey;

      if (isCtrlOrMeta && key === "c") {
        if (event.shiftKey || terminal.hasSelection()) {
          const selection = terminal.getSelection();
          if (selection) {
            void navigator.clipboard?.writeText(selection).then(() => {
              showToast("Copié dans le presse-papiers");
            });
            terminal.clearSelection();
          }
          event.preventDefault();
          return false;
        }
        // Aucune sélection : laisse xterm transmettre SIGINT (^C) au noyau Debian
        return true;
      }

      if (isCtrlOrMeta && (key === "+" || key === "=")) {
        event.preventDefault();
        onZoomStepRef.current?.(1);
        return false;
      }

      if (isCtrlOrMeta && key === "-") {
        event.preventDefault();
        onZoomStepRef.current?.(-1);
        return false;
      }

      if (isCtrlOrMeta && key === "0") {
        event.preventDefault();
        onZoomStepRef.current?.("reset");
        return false;
      }

      if (isCtrlOrMeta && key === "v") {
        event.preventDefault();
        if (navigator.clipboard?.readText) {
          void navigator.clipboard
            .readText()
            .then((text) => {
              if (!text) return;
              const normalized = text.replace(/\r\n/g, "\r").replace(/\n/g, "\r");
              onUserInputRef.current(normalized);
            })
            .catch(() => {
              showToast("Autorisez le presse-papiers pour coller");
            });
        }
        return false;
      }

      if (isCtrlOrMeta && (key === "+" || key === "=")) {
        event.preventDefault();
        onZoomStepRef.current?.(1);
        return false;
      }

      if (isCtrlOrMeta && key === "-") {
        event.preventDefault();
        onZoomStepRef.current?.(-1);
        return false;
      }

      if (isCtrlOrMeta && key === "0") {
        event.preventDefault();
        onZoomStepRef.current?.("reset");
        return false;
      }

      return true;
    });

    // Gestion native du collage (clic droit -> Coller ou menu navigateur)
    const handleNativePaste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData("text");
      if (!text) return;
      event.preventDefault();
      const normalized = text.replace(/\r\n/g, "\r").replace(/\n/g, "\r");
      onUserInputRef.current(normalized);
    };
    container.addEventListener("paste", handleNativePaste);

    const dataDisposable = terminal.onData((data) => {
      onUserInputRef.current(data);
    });

    const safeFitAndNotify = () => {
      try {
        if (container.clientWidth < 40 || container.clientHeight < 40) return;
        fitAddon.fit();
        onResizeRef.current({
          cols: terminal.cols,
          rows: terminal.rows,
        });
      } catch {
        // Ignore transient layout measurements
      }
    };

    let resizeTimer: number | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(safeFitAndNotify, 80);
    });
    resizeObserver.observe(container);

    // Recalcule la grille xterm dès que les polices web (JetBrains Mono) finissent de charger
    let fontsCancelled = false;
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!fontsCancelled) {
          window.setTimeout(safeFitAndNotify, 50);
        }
      });
    }

    onTerminalMountRef.current({
      write: (text: string) => terminal.write(text),
      reset: () => terminal.reset(),
      focus: () => terminal.focus(),
      fit: safeFitAndNotify,
      getGeometry: () => ({ cols: terminal.cols, rows: terminal.rows }),
    });

    return () => {
      fontsCancelled = true;
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeObserver.disconnect();
      container.removeEventListener("paste", handleNativePaste);
      dataDisposable.dispose();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mise à jour dynamique du thème terminal (clair/sombre directement dans le terminal)
  useEffect(() => {
    if (!terminalRef.current) return;
    terminalRef.current.options.theme = terminalThemeMode
      ? resolveXtermTheme(terminalThemeMode, terminalThemeMode === "dark")
      : resolveXtermTheme(appTheme, keepDebianClassicBg);
  }, [appTheme, keepDebianClassicBg, terminalThemeMode]);

  // Mise à jour dynamique de la taille de police (zoom +/-/reset) + re-fit automatique
  useEffect(() => {
    if (!terminalRef.current) return;
    terminalRef.current.options.fontSize = fontSize;
    try {
      fitAddonRef.current?.fit();
      onResizeRef.current({
        cols: terminalRef.current.cols,
        rows: terminalRef.current.rows,
      });
    } catch {
      // Ignore transient fit errors
    }
  }, [fontSize]);

  // Donne automatiquement le focus et recale les dimensions exactes dès que la fenêtre flottante est prête
  useEffect(() => {
    if (status === "ready") {
      const syncNow = () => {
        try {
          fitAddonRef.current?.fit();
          if (terminalRef.current) {
            onResizeRef.current({
              cols: terminalRef.current.cols,
              rows: terminalRef.current.rows,
            });
          }
          terminalRef.current?.focus();
        } catch {
          // Ignore transient layout measurements
        }
      };
      syncNow();
      const t = window.setTimeout(syncNow, 220);
      return () => window.clearTimeout(t);
    }
  }, [status]);

  const terminalBg = effectiveTheme.background;
  const isLoadingOverlayVisible =
    status === "idle" ||
    status === "downloading-assets" ||
    status === "booting" ||
    status === "provisioning";

  return (
    <div
      className="relative flex-1 w-full h-full min-h-0 overflow-hidden"
      style={{ backgroundColor: terminalBg }}
    >
      {/* Conteneur xterm.js : marge sur le parent, 0 padding sur containerRef pour un calcul FitAddon exact au pixel près */}
      <div
        onClick={() => {
          if (status === "ready") {
            terminalRef.current?.focus();
          }
        }}
        className={`w-full h-full p-2.5 ${
          status === "ready" ? "" : "pointer-events-none select-none"
        }`}
      >
        <div
          ref={containerRef}
          className="w-full h-full overflow-hidden"
          aria-label="Terminal Linux Debian"
        />
      </div>

      {/* Toast discret copier/coller */}
      {clipboardNotice && (
        <div className="pointer-events-none absolute top-3 right-4 z-30 rounded-md bg-neutral-900/95 border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-100 shadow-lg">
          {clipboardNotice}
        </div>
      )}

      {/* Écran de chargement propre masquant le boot noyau & l'injection série */}
      {isLoadingOverlayVisible && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-6 bg-neutral-950/95 backdrop-blur-sm text-neutral-100">
          <div className="w-full max-w-xl rounded-2xl border border-neutral-800 bg-neutral-900/90 p-6 sm:p-8 shadow-2xl space-y-6">
            <div className="flex items-start gap-4">
              <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                <Loader2 className="w-5 h-5 text-emerald-400 animate-spin" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg font-bold tracking-tight text-white">
                  {status === "downloading-assets" && !downloadProgress?.fromCache
                    ? "Téléchargement de l'environnement Linux pour utilisation hors-ligne..."
                    : "Initialisation de votre machine Debian..."}
                </h2>
                <p className="text-sm text-neutral-300">{statusDetail}</p>
                <p className="text-xs font-terminal text-emerald-400/90">
                  {username}@{hostname}:~$ · Debian Linux · v86 WASM
                </p>
              </div>
            </div>

            {/* Barre de progression précise (Mo / %) lors du téléchargement */}
            {downloadProgress && status === "downloading-assets" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-neutral-300">
                  <span className="truncate max-w-[65%]">
                    {downloadProgress.fromCache
                      ? `Chargement depuis le cache OPFS (${downloadProgress.assetName})`
                      : `Téléchargement : ${downloadProgress.assetName}`}
                  </span>
                  <span className="font-terminal font-semibold text-white">
                    {formatMB(downloadProgress.loadedBytes)}
                    {downloadProgress.totalBytes
                      ? ` / ${formatMB(downloadProgress.totalBytes)}`
                      : ""}
                    {downloadProgress.percent !== null
                      ? ` (${downloadProgress.percent}%)`
                      : ""}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-neutral-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-200"
                    style={{
                      width: `${downloadProgress.percent ?? 35}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Barre d'activité propre pendant le boot / provisionnement */}
            {(status === "booting" || status === "provisioning") && (
              <div className="h-1.5 w-full rounded-full bg-neutral-800 overflow-hidden">
                <div className="h-full w-2/3 bg-emerald-500/80 rounded-full animate-pulse" />
              </div>
            )}

            {/* Étapes visuelles du démarrage réel */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div
                className={`rounded-lg border px-3 py-2 ${
                  status === "downloading-assets"
                    ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-300"
                    : "border-neutral-800 bg-neutral-950/60 text-neutral-400"
                }`}
              >
                1. Image &amp; WASM
              </div>
              <div
                className={`rounded-lg border px-3 py-2 ${
                  status === "booting"
                    ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-300"
                    : "border-neutral-800 bg-neutral-950/60 text-neutral-400"
                }`}
              >
                2. Noyau Linux
              </div>
              <div
                className={`rounded-lg border px-3 py-2 ${
                  status === "provisioning"
                    ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-300"
                    : "border-neutral-800 bg-neutral-950/60 text-neutral-400"
                }`}
              >
                3. Profil &amp; Shell
              </div>
            </div>

            {/* Journal série ttyS0 repliable pour diagnostic / curiosité */}
            <div className="border-t border-neutral-800 pt-3">
              <button
                type="button"
                onClick={() => setShowBootLogs((prev) => !prev)}
                className="flex items-center gap-2 text-xs text-neutral-400 hover:text-neutral-200 transition-colors"
              >
                <Cpu className="w-3.5 h-3.5" />
                <span>Console noyau série (ttyS0)</span>
                {showBootLogs ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
              {showBootLogs && (
                <pre className="mt-2 max-h-40 overflow-y-auto rounded-lg bg-black border border-neutral-800 p-3 text-[11px] leading-relaxed font-terminal text-neutral-300 whitespace-pre-wrap break-all">
                  {bootLogs || "En attente des premiers octets sur /dev/ttyS0..."}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Écran d'absence d'image configurée (aucune URL morte codée en dur) */}
      {status === "needs-image" && (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-4 sm:p-6 bg-neutral-950/95 text-neutral-100 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-neutral-800 bg-neutral-900 p-6 sm:p-8 shadow-2xl space-y-6 my-auto">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                <TerminalIcon className="w-5 h-5 text-amber-400" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white">
                  Image disque Debian requise
                </h2>
                <p className="text-sm text-neutral-300 mt-1">
                  <code className="text-amber-300">
                    NEXT_PUBLIC_DEBIAN_IMAGE_URL
                  </code>{" "}
                  n&apos;est pas encore défini. SIMPLE VM n&apos;utilise
                  aucune simulation ni URL morte : chargez une image Debian{" "}
                  <code>i386</code> locale (générée via{" "}
                  <code>scripts/build-debian-image.sh</code>) ou indiquez
                  l&apos;URL de votre CDN (Cloudflare R2 / GitHub Releases /
                  Hugging Face).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Option 1 : Fichier local .img + snapshot optionnel */}
              <div className="rounded-xl border border-neutral-800 bg-neutral-950/70 p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <FolderOpen className="w-4 h-4 text-emerald-400" />
                  Charger depuis votre machine
                </div>
                <div className="space-y-2 text-xs">
                  <label className="block text-neutral-400">
                    Image disque Debian (<code>.img</code> /{" "}
                    <code>.raw</code>) *
                    <input
                      type="file"
                      accept=".img,.raw,.bin,.iso"
                      onChange={(e) =>
                        setLocalDiskFile(e.target.files?.[0] ?? null)
                      }
                      className="mt-1 block w-full text-neutral-200 file:mr-2 file:rounded-md file:border-0 file:bg-neutral-800 file:px-2.5 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-neutral-700"
                    />
                  </label>
                  <label className="block text-neutral-400">
                    Snapshot mémoire v86 optionnel (<code>.bin</code> /{" "}
                    <code>.zst</code>)
                    <input
                      type="file"
                      accept=".bin,.zst,.state"
                      onChange={(e) =>
                        setLocalStateFile(e.target.files?.[0] ?? null)
                      }
                      className="mt-1 block w-full text-neutral-200 file:mr-2 file:rounded-md file:border-0 file:bg-neutral-800 file:px-2.5 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-neutral-700"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={!localDiskFile}
                  onClick={() => {
                    if (localDiskFile) {
                      onSelectLocalFiles(
                        localDiskFile,
                        localStateFile ?? undefined
                      );
                    }
                  }}
                  className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed px-3 py-2 text-xs font-semibold text-white transition-colors"
                >
                  Démarrer Debian depuis ce fichier
                </button>
              </div>

              {/* Option 2 : URL CDN externe */}
              <div className="rounded-xl border border-neutral-800 bg-neutral-950/70 p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Globe className="w-4 h-4 text-sky-400" />
                  Charger depuis un CDN externe
                </div>
                <div className="space-y-2 text-xs">
                  <label className="block text-neutral-400">
                    URL de l&apos;image disque Debian *
                    <input
                      type="url"
                      value={customImageUrl}
                      onChange={(e) => setCustomImageUrl(e.target.value)}
                      placeholder="https://pub-xxx.r2.dev/debian12-i386.img"
                      className="mt-1 w-full rounded-md bg-neutral-900 border border-neutral-700 px-2.5 py-1.5 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-sky-500"
                    />
                  </label>
                  <label className="block text-neutral-400">
                    URL du snapshot mémoire (optionnel)
                    <input
                      type="url"
                      value={customStateUrl}
                      onChange={(e) => setCustomStateUrl(e.target.value)}
                      placeholder="https://pub-xxx.r2.dev/debian12-state.bin.zst"
                      className="mt-1 w-full rounded-md bg-neutral-900 border border-neutral-700 px-2.5 py-1.5 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-sky-500"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={!customImageUrl.trim()}
                  onClick={() =>
                    onSubmitCustomUrls(
                      customImageUrl.trim(),
                      customStateUrl.trim() || undefined
                    )
                  }
                  className="w-full rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 disabled:cursor-not-allowed px-3 py-2 text-xs font-semibold text-white transition-colors"
                >
                  Télécharger et démarrer Debian
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Écran d'erreur propre avec relance */}
      {status === "error" && (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-6 bg-neutral-950/95 text-neutral-100">
          <div className="w-full max-w-lg rounded-2xl border border-red-900/60 bg-neutral-900 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-red-500 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="text-base font-bold text-white">
                  Impossible de démarrer la machine Debian
                </h2>
                <p className="text-sm text-neutral-300">
                  {errorMessage || statusDetail}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onRetry}
                className="rounded-lg bg-red-600 hover:bg-red-500 px-4 py-2 text-xs font-semibold text-white transition-colors"
              >
                Réessayer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
