"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Download,
  FolderSync,
  HardDrive,
  KeyRound,
  Loader2,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  Sun,
  Trash2,
  Unlink,
  Upload,
  User,
  Wifi,
  X,
} from "lucide-react";
import { opfsStorage } from "@/lib/storage/opfs-storage";
import { checkRelayConnectivity } from "@/lib/vm/relay-health";
import {
  validateLinuxHostname,
  validateLinuxUsername,
  validatePassword,
} from "@/lib/vm/session-intent";
import { useTheme } from "@/components/theme/ThemeContext";
import type {
  HotUpdateResult,
  NetworkRelayType,
  StorageUsageReport,
  VMLifecycleStatus,
} from "@/types/vm";

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  vmStatus: VMLifecycleStatus;
  currentUsername: string;
  currentHostname: string;
  currentRelayUrl: string;
  currentRelayType: NetworkRelayType;
  lastSavedAt: string | null;
  isSavingSession: boolean;
  onHotUpdateUsername: (nextUsername: string) => Promise<HotUpdateResult>;
  onHotUpdateHostname: (
    nextHostname: string,
    options?: { reloadShell?: boolean }
  ) => Promise<HotUpdateResult>;
  onHotUpdatePasswords: (params: {
    username?: string;
    userPassword?: string;
    rootPassword?: string;
  }) => Promise<HotUpdateResult>;
  onSaveRelayConfig: (
    relayUrl: string,
    relayType: NetworkRelayType,
    restartNow: boolean
  ) => void;
  onSaveSession: () => Promise<void>;
  onExportSession: () => Promise<void>;
  onTriggerImportSession: () => void;
  onExportHomeFiles: () => Promise<void>;
  onTriggerImportHomeFiles: () => void;
  pcSyncSupported: boolean;
  linkedPcFolderName: string | null;
  pcSyncBusy: boolean;
  pcSyncFeedback: string | null;
  onLinkPcFolder: () => Promise<void>;
  onSyncToPcFolder: () => Promise<void>;
  onImportFromPcFolder: () => Promise<void>;
  onUnlinkPcFolder: () => Promise<void>;
  onResetMachine: () => Promise<void>;
  onPurgeAllCache: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 o";
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} Go`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export function SettingsDrawer({
  open,
  onClose,
  vmStatus,
  currentUsername,
  currentHostname,
  currentRelayUrl,
  currentRelayType,
  lastSavedAt,
  isSavingSession,
  onHotUpdateUsername,
  onHotUpdateHostname,
  onHotUpdatePasswords,
  onSaveRelayConfig,
  onSaveSession,
  onExportSession,
  onTriggerImportSession,
  onExportHomeFiles,
  onTriggerImportHomeFiles,
  pcSyncSupported,
  linkedPcFolderName,
  pcSyncBusy,
  pcSyncFeedback,
  onLinkPcFolder,
  onSyncToPcFolder,
  onImportFromPcFolder,
  onUnlinkPcFolder,
  onResetMachine,
  onPurgeAllCache,
}: SettingsDrawerProps) {
  const {
    theme,
    setTheme,
    keepDebianClassicBg,
    setKeepDebianClassicBg,
  } = useTheme();

  // Formulaire profil à chaud
  const [usernameInput, setUsernameInput] = useState(currentUsername);
  const [hostnameInput, setHostnameInput] = useState(currentHostname);
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newRootPassword, setNewRootPassword] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Formulaire relais réseau
  const [relayInput, setRelayInput] = useState(currentRelayUrl);
  const [relayTypeInput, setRelayTypeInput] =
    useState<NetworkRelayType>(currentRelayType);
  const [relayTestStatus, setRelayTestStatus] = useState<string | null>(null);
  const [testingRelay, setTestingRelay] = useState(false);

  // Rapport stockage OPFS
  const [storageReport, setStorageReport] = useState<StorageUsageReport | null>(
    null
  );
  const [loadingStorage, setLoadingStorage] = useState(false);

  // Confirmation double-clic réinitialisation
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);

  const vmReady = vmStatus === "ready";

  useEffect(() => {
    if (!profileBusy) {
      setUsernameInput(currentUsername);
      setHostnameInput(currentHostname);
    }
  }, [currentUsername, currentHostname, profileBusy]);

  useEffect(() => {
    setRelayInput(currentRelayUrl);
    setRelayTypeInput(currentRelayType);
  }, [currentRelayUrl, currentRelayType]);

  const refreshStorage = async () => {
    setLoadingStorage(true);
    try {
      const report = await opfsStorage.getStorageUsageReport();
      setStorageReport(report);
    } finally {
      setLoadingStorage(false);
    }
  };

  useEffect(() => {
    if (!open) {
      setConfirmReset(false);
      setConfirmPurge(false);
      return;
    }
    void refreshStorage();

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleApplyProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setProfileFeedback(null);

    const trimmedUser = usernameInput.trim();
    const trimmedHost = hostnameInput.trim();

    const userErr = validateLinuxUsername(trimmedUser);
    if (userErr) {
      setProfileFeedback({ ok: false, message: userErr });
      return;
    }
    const hostErr = validateLinuxHostname(trimmedHost);
    if (hostErr) {
      setProfileFeedback({ ok: false, message: hostErr });
      return;
    }
    if (newUserPassword) {
      const err = validatePassword(newUserPassword, "mot de passe utilisateur");
      if (err) {
        setProfileFeedback({ ok: false, message: err });
        return;
      }
    }
    if (newRootPassword) {
      const err = validatePassword(newRootPassword, "mot de passe root");
      if (err) {
        setProfileFeedback({ ok: false, message: err });
        return;
      }
    }

    setProfileBusy(true);
    const messages: string[] = [];
    let allOk = true;

    const willChangeUser = trimmedUser !== currentUsername;
    let effectiveUsername = currentUsername;

    try {
      if (trimmedHost !== currentHostname) {
        const res = await onHotUpdateHostname(trimmedHost, {
          // Si on change aussi l'utilisateur juste après, le switch su - rechargera déjà le shell
          reloadShell: !willChangeUser,
        });
        messages.push(res.message);
        if (!res.ok) allOk = false;
      }

      if (willChangeUser) {
        const res = await onHotUpdateUsername(trimmedUser);
        messages.push(res.message);
        if (res.ok) {
          effectiveUsername = trimmedUser;
        } else {
          allOk = false;
        }
      }

      if (newUserPassword || newRootPassword) {
        const res = await onHotUpdatePasswords({
          username: effectiveUsername,
          userPassword: newUserPassword || undefined,
          rootPassword: newRootPassword || undefined,
        });
        messages.push(res.message);
        if (!res.ok) allOk = false;
        if (res.ok) {
          setNewUserPassword("");
          setNewRootPassword("");
        }
      }

      if (messages.length === 0) {
        setProfileFeedback({
          ok: true,
          message: "Aucune modification détectée.",
        });
      } else {
        setProfileFeedback({
          ok: allOk,
          message: messages.join(" "),
        });
      }
    } finally {
      setProfileBusy(false);
    }
  };

  const handleTestRelay = async () => {
    setTestingRelay(true);
    setRelayTestStatus(null);
    try {
      const res = await checkRelayConnectivity(relayInput, relayTypeInput);
      setRelayTestStatus(
        res.reachable
          ? `Relais joignable (${res.latencyMs ?? 0} ms)`
          : `Relais injoignable : ${res.reason}`
      );
    } finally {
      setTestingRelay(false);
    }
  };

  const usagePercent =
    storageReport && storageReport.quotaBytes > 0
      ? Math.min(
          100,
          Math.round((storageReport.usageBytes / storageReport.quotaBytes) * 100)
        )
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Paramètres SIMPLE VM"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="relative w-full max-w-md h-full bg-[var(--bg-primary)] text-[var(--text-primary)] border-l border-[var(--border-subtle)] shadow-2xl flex flex-col overflow-hidden">
        {/* En-tête tiroir */}
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-base font-extrabold tracking-tight">
              Paramètres &amp; Profil Debian
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              La VM continue de tourner en arrière-plan sans interruption.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
            aria-label="Fermer les paramètres"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Contenu scrollable */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* SECTION 1 : Profil & Identifiants à chaud */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)] flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" />
                Identifiants Debian (à chaud)
              </h3>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                  vmReady
                    ? "bg-emerald-500/15 text-emerald-500"
                    : "bg-amber-500/15 text-amber-500"
                }`}
              >
                {vmReady ? "VM active" : "En attente VM"}
              </span>
            </div>

            <form
              onSubmit={(e) => void handleApplyProfile(e)}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 space-y-3"
            >
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    Utilisateur
                  </span>
                  <input
                    type="text"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    disabled={!vmReady || profileBusy}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-terminal focus:outline-none focus:border-[var(--border-strong)] disabled:opacity-50"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1">
                    <Server className="w-3 h-3" />
                    Hostname
                  </span>
                  <input
                    type="text"
                    value={hostnameInput}
                    onChange={(e) => setHostnameInput(e.target.value)}
                    disabled={!vmReady || profileBusy}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-terminal focus:outline-none focus:border-[var(--border-strong)] disabled:opacity-50"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1">
                    <KeyRound className="w-3 h-3" />
                    Nouveau mdp user
                  </span>
                  <input
                    type="password"
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    placeholder="(inchangé)"
                    disabled={!vmReady || profileBusy}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-terminal focus:outline-none focus:border-[var(--border-strong)] disabled:opacity-50"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    Nouveau mdp root
                  </span>
                  <input
                    type="password"
                    value={newRootPassword}
                    onChange={(e) => setNewRootPassword(e.target.value)}
                    placeholder="(inchangé)"
                    disabled={!vmReady || profileBusy}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-terminal focus:outline-none focus:border-[var(--border-strong)] disabled:opacity-50"
                  />
                </label>
              </div>

              {profileFeedback && (
                <p
                  className={`text-xs rounded-lg px-3 py-2 border ${
                    profileFeedback.ok
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                      : "border-red-500/40 bg-red-500/10 text-red-500"
                  }`}
                >
                  {profileFeedback.message}
                </p>
              )}

              <button
                type="submit"
                disabled={!vmReady || profileBusy}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-contrast)] px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
              >
                {profileBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                Appliquer immédiatement dans Debian
              </button>
            </form>
          </section>

          {/* SECTION 2 : Double Thème Strict & Fond Debian */}
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)] flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5" />
              Apparence &amp; Double Thème Strict
            </h3>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 space-y-4">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setTheme("light")}
                  className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                    theme === "light"
                      ? "border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-contrast)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  Clair (Bleu/Blanc)
                </button>
                <button
                  type="button"
                  onClick={() => setTheme("dark")}
                  className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                    theme === "dark"
                      ? "border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--accent-contrast)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" />
                  Sombre (Rouge/Noir)
                </button>
              </div>

              {/* Interrupteur dédié fond classique Debian */}
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Monitor className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                    Fond classique Debian dans le terminal
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Conserve le noir/gris Debian (<code>#0C0C0C</code>) quel que
                    soit le thème global.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={keepDebianClassicBg}
                  onClick={() => setKeepDebianClassicBg(!keepDebianClassicBg)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    keepDebianClassicBg
                      ? "bg-[var(--accent-primary)]"
                      : "bg-neutral-500/40"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      keepDebianClassicBg ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* SECTION 3 : Relais Réseau WebSocket */}
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)] flex items-center gap-1.5">
              <Wifi className="w-3.5 h-3.5" />
              Relais Réseau WebSocket (apt / curl / git)
            </h3>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 space-y-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  URL du relais (<code>network_relay_url</code>)
                </span>
                <input
                  type="text"
                  value={relayInput}
                  onChange={(e) => setRelayInput(e.target.value)}
                  placeholder="wss://votre-relais.onrender.com/"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-terminal focus:outline-none focus:border-[var(--border-strong)]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  Protocole v86
                </span>
                <select
                  value={relayTypeInput}
                  onChange={(e) =>
                    setRelayTypeInput(e.target.value as NetworkRelayType)
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-terminal focus:outline-none focus:border-[var(--border-strong)]"
                >
                  <option value="wisp">wisp (Recommandé — relais /relay)</option>
                  <option value="ws">ws (websockproxy Ethernet classique)</option>
                  <option value="fetch">fetch (mode proxy HTTP navigateur)</option>
                </select>
              </label>

              {relayTestStatus && (
                <p className="text-[11px] text-[var(--text-secondary)] bg-[var(--bg-primary)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5">
                  {relayTestStatus}
                </p>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleTestRelay()}
                  disabled={testingRelay}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[var(--border-strong)] px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
                >
                  {testingRelay ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wifi className="w-3.5 h-3.5" />
                  )}
                  Tester
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSaveRelayConfig(relayInput.trim(), relayTypeInput, true)
                  }
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Appliquer &amp; relancer
                </button>
              </div>
            </div>
          </section>

          {/* SECTION 4 : Stockage Durable (/home 256 Go, Dossier PC, OPFS) */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)] flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5" />
                Stockage Durable &amp; Sauvegarde
              </h3>
              <button
                type="button"
                onClick={() => void refreshStorage()}
                className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3 h-3 ${loadingStorage ? "animate-spin" : ""}`}
                />
                Actualiser
              </button>
            </div>

            {/* 4A. Mes fichiers /home (256 Go libres, export/import léger .tar.gz) */}
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-[var(--text-primary)]">
                    Disque personnel <code>/home/{currentUsername}</code>
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    256 Go disponibles · fichiers &amp; historique Bash préservés
                    à chaque mise à jour.
                  </p>
                </div>
                <span className="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                  9p · 256 Go
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void onExportHomeFiles().then(() => refreshStorage())
                  }
                  disabled={!vmReady || isSavingSession || pcSyncBusy}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                  title="Télécharger une archive légère (.tar.gz) de vos fichiers et de votre historique"
                >
                  <Download className="w-3.5 h-3.5" />
                  Exporter .tar.gz
                </button>
                <button
                  type="button"
                  onClick={onTriggerImportHomeFiles}
                  disabled={!vmReady || isSavingSession || pcSyncBusy}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-[var(--bg-primary)] hover:border-emerald-500 disabled:opacity-40 px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                  title="Importer une archive (.tar.gz ou .tar) dans votre /home sans redémarrer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Importer .tar.gz
                </button>
              </div>

              {/* 4B. Synchronisation avec un vrai dossier du PC (File System Access API) */}
              <div className="pt-3 border-t border-emerald-500/20 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold flex items-center gap-1.5">
                    <FolderSync className="w-3.5 h-3.5 text-emerald-500" />
                    Dossier réel du PC (stockage à vie)
                  </span>
                  {linkedPcFolderName && (
                    <span className="font-terminal text-[10px] px-2 py-0.5 rounded bg-[var(--bg-primary)] border border-[var(--border-subtle)] truncate max-w-[140px]">
                      {linkedPcFolderName}
                    </span>
                  )}
                </div>

                {pcSyncSupported ? (
                  linkedPcFolderName ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => void onSyncToPcFolder()}
                          disabled={!vmReady || pcSyncBusy}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-contrast)] px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                          title="Copier /home vers votre dossier local sur le PC"
                        >
                          {pcSyncBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ArrowUpFromLine className="w-3.5 h-3.5" />
                          )}
                          Vers le PC
                        </button>
                        <button
                          type="button"
                          onClick={() => void onImportFromPcFolder()}
                          disabled={!vmReady || pcSyncBusy}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                          title="Importer les fichiers de votre dossier PC dans /home"
                        >
                          <ArrowDownToLine className="w-3.5 h-3.5" />
                          Depuis le PC
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onUnlinkPcFolder()}
                        disabled={pcSyncBusy}
                        className="w-full inline-flex items-center justify-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-red-500 py-0.5 transition-colors cursor-pointer"
                      >
                        <Unlink className="w-3 h-3" />
                        Délier ce dossier PC
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                        Liez un vrai dossier de votre ordinateur (ex.{" "}
                        <code>Documents/SimpleVM</code>) pour conserver vos
                        projets même si le navigateur est vidé.
                      </p>
                      <button
                        type="button"
                        onClick={() => void onLinkPcFolder()}
                        disabled={pcSyncBusy}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-40 px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <FolderSync className="w-3.5 h-3.5 text-emerald-500" />
                        Lier un dossier de mon PC
                      </button>
                    </div>
                  )
                ) : (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Sur mobile ou ce navigateur, vos fichiers sont sauvegardés
                    automatiquement dans OPFS et exportables en{" "}
                    <code>.tar.gz</code> ci-dessus.
                  </p>
                )}

                {pcSyncFeedback && (
                  <p className="text-[11px] text-emerald-500 bg-[var(--bg-primary)] border border-emerald-500/30 rounded-lg px-2.5 py-1.5">
                    {pcSyncFeedback}
                  </p>
                )}
              </div>
            </div>

            {/* 4C. Session complète v86 (OPFS) */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-muted)]">
                  Sauvegarde auto (toutes les 60 s)
                </span>
                <span className="font-terminal font-semibold text-emerald-500">
                  {lastSavedAt
                    ? new Date(lastSavedAt).toLocaleTimeString("fr-FR", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "Active dès VM prête"}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void onSaveSession().then(() => refreshStorage())
                  }
                  disabled={!vmReady || isSavingSession}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-contrast)] px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Sauver
                </button>
                <button
                  type="button"
                  onClick={() => void onExportSession()}
                  disabled={!vmReady || isSavingSession}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Snapshot
                </button>
                <button
                  type="button"
                  onClick={onTriggerImportSession}
                  disabled={isSavingSession}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[var(--border-strong)] disabled:opacity-40 px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Importer
                </button>
              </div>

              {/* Détail de l'espace disque local */}
              {storageReport && (
                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)]">
                      Moteur de cache
                    </span>
                    <span className="font-terminal font-semibold uppercase">
                      {storageReport.backend}{" "}
                      {storageReport.persisted && (
                        <ShieldCheck className="inline w-3.5 h-3.5 text-emerald-500 ml-0.5" />
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)]">
                      Archive /home (.tar.gz)
                    </span>
                    <span className="font-terminal text-emerald-500 font-semibold">
                      {formatBytes(storageReport.savedHomeBytes)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)]">
                      Image Debian
                    </span>
                    <span className="font-terminal">
                      {formatBytes(storageReport.cachedImageBytes)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)]">
                      Snapshot initial
                    </span>
                    <span className="font-terminal">
                      {formatBytes(storageReport.cachedStateBytes)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-muted)]">
                      Session sauvegardée
                    </span>
                    <span className="font-terminal">
                      {formatBytes(storageReport.savedSessionBytes)}
                    </span>
                  </div>

                  {storageReport.quotaBytes > 0 && (
                    <div className="pt-1 space-y-1">
                      <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
                        <span>Total utilisé</span>
                        <span className="font-terminal">
                          {formatBytes(storageReport.usageBytes)} /{" "}
                          {formatBytes(storageReport.quotaBytes)} ({usagePercent}
                          %)
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[var(--bg-primary)] overflow-hidden">
                        <div
                          className="h-full bg-[var(--accent-primary)] transition-all"
                          style={{ width: `${Math.max(2, usagePercent)}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* SECTION 5 : Réinitialisation propre */}
          <section className="space-y-3 pb-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-red-500 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              Maintenance &amp; Réinitialisation
            </h3>

            <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4 space-y-3">
              <p className="text-xs text-[var(--text-muted)]">
                Système cassé pendant un TP (<code>rm -rf</code>, erreur{" "}
                <code>/etc/sudoers</code>) ? Réinitialisez Debian en conservant
                l&apos;image disque en cache hors-ligne.
              </p>

              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-red-500/50 text-red-500 hover:bg-red-500 hover:text-white px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Réinitialiser la machine Debian
                </button>
              ) : (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmReset(false);
                      void onResetMachine().then(() => {
                        void refreshStorage();
                        onClose();
                      });
                    }}
                    className="flex-1 rounded-lg bg-red-600 hover:bg-red-500 text-white px-3 py-2 text-xs font-bold transition-colors cursor-pointer"
                  >
                    Confirmer la réinitialisation
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-xs font-medium cursor-pointer"
                  >
                    Annuler
                  </button>
                </div>
              )}

              <div className="pt-2 border-t border-red-500/20">
                {!confirmPurge ? (
                  <button
                    type="button"
                    onClick={() => setConfirmPurge(true)}
                    className="w-full inline-flex items-center justify-center gap-1.5 text-[11px] text-[var(--text-muted)] hover:text-red-500 py-1 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    Vider complètement le cache OPFS (image + sessions)
                  </button>
                ) : (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmPurge(false);
                        void onPurgeAllCache().then(() => refreshStorage());
                      }}
                      className="flex-1 rounded-lg bg-red-700 hover:bg-red-600 text-white px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                    >
                      Tout effacer dans OPFS
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmPurge(false)}
                      className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-[11px] cursor-pointer"
                    >
                      Annuler
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
