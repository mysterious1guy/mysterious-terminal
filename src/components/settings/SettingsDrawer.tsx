"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  FolderCheck,
  FolderPlus,
  HardDrive,
  KeyRound,
  Loader2,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  Sun,
  Tag,
  Trash2,
  Unlink,
  User,
  Wifi,
  X,
} from "lucide-react";
import { checkRelayConnectivity } from "@/lib/vm/relay-health";
import {
  validateLinuxHostname,
  validateLinuxUsername,
  validatePassword,
} from "@/lib/vm/session-intent";
import { useTheme } from "@/components/theme/ThemeContext";
import { ConfirmDeleteSessionModal } from "@/components/storage/ConfirmDeleteSessionModal";
import { PcFolderBrowserTip } from "@/components/storage/PcFolderBrowserTip";
import { GoogleDriveIcon } from "@/components/storage/GoogleDriveIcon";
import {
  detectPcFolderBlockInfo,
  type PcFolderBlockInfo,
} from "@/lib/storage/pc-folder-sync";
import type {
  HotUpdateResult,
  NetworkRelayType,
  StorageAlertState,
  StoragePreferenceMode,
  VMLifecycleStatus,
} from "@/types/vm";
import type { DriveQuotaInfo } from "@/lib/storage/google-drive-sync";

function formatStorageSize(bytes: number): string {
  if (bytes <= 0) return "0 o";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} Go`;
}

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  vmStatus: VMLifecycleStatus;
  currentSessionName: string;
  currentUsername: string;
  currentHostname: string;
  currentRelayUrl: string;
  currentRelayType: NetworkRelayType;
  lastSavedAt: string | null;
  isSavingSession: boolean;
  onUpdateSessionName: (nextName: string) => Promise<void>;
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
  activeStorageMode: StoragePreferenceMode;
  driveConfigured: boolean;
  driveEmail: string | null;
  driveNeedsReconnect: boolean;
  driveLastSyncedAt: string | null;
  driveQuota: DriveQuotaInfo | null;
  driveBusy: boolean;
  driveFeedback: string | null;
  onConnectDrive: () => Promise<void>;
  onSwitchDriveAccount: () => Promise<void>;
  onDisconnectDrive: () => void;
  pcSyncSupported: boolean;
  linkedPcFolderLabel: string | null;
  linkedPcWorkspaceName: string | null;
  linkedPcFolderGranted: boolean;
  pcSyncBusy: boolean;
  pcSyncFeedback: string | null;
  onLinkPcFolder: () => Promise<void>;
  onReactivatePcFolder: () => Promise<void>;
  onUnlinkPcFolder: () => Promise<void>;
  onSwitchToBrowserOnly: () => Promise<void>;
  storageAlert: StorageAlertState | null;
  browserUsageBytes: number;
  browserQuotaBytes: number;
  onDismissStorageAlert: () => void;
  onResetMachine: (options: {
    deletePcFolder: boolean;
    deleteDriveBackup: boolean;
  }) => Promise<void>;
  onPurgeAllCache: (options: {
    deletePcFolder: boolean;
    deleteDriveBackup: boolean;
  }) => Promise<void>;
}

export function SettingsDrawer({
  open,
  onClose,
  vmStatus,
  currentSessionName,
  currentUsername,
  currentHostname,
  currentRelayUrl,
  currentRelayType,
  lastSavedAt,
  isSavingSession,
  onUpdateSessionName,
  onHotUpdateUsername,
  onHotUpdateHostname,
  onHotUpdatePasswords,
  onSaveRelayConfig,
  onSaveSession,
  activeStorageMode,
  driveConfigured,
  driveEmail,
  driveNeedsReconnect,
  driveLastSyncedAt,
  driveQuota,
  driveBusy,
  driveFeedback,
  onConnectDrive,
  onSwitchDriveAccount,
  onDisconnectDrive,
  pcSyncSupported,
  linkedPcFolderLabel,
  linkedPcWorkspaceName,
  linkedPcFolderGranted,
  pcSyncBusy,
  pcSyncFeedback,
  onLinkPcFolder,
  onReactivatePcFolder,
  onUnlinkPcFolder,
  onSwitchToBrowserOnly,
  storageAlert,
  browserUsageBytes,
  browserQuotaBytes,
  onDismissStorageAlert,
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
  const [sessionNameInput, setSessionNameInput] = useState(currentSessionName);
  const [usernameInput, setUsernameInput] = useState(currentUsername);
  const [pcBlockInfo, setPcBlockInfo] = useState<PcFolderBlockInfo | null>(null);

  useEffect(() => {
    setSessionNameInput(currentSessionName);
  }, [currentSessionName]);

  useEffect(() => {
    if (!pcSyncSupported) {
      void detectPcFolderBlockInfo().then((info) => setPcBlockInfo(info));
    }
  }, [pcSyncSupported]);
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

  // Modale de confirmation solide (taper son nom d'utilisateur)
  const [dangerModal, setDangerModal] = useState<null | "reset" | "purge">(null);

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

  useEffect(() => {
    if (!open) {
      setDangerModal(null);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !dangerModal) onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [dangerModal, open, onClose]);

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
      const trimmedSession = sessionNameInput.trim();
      if (trimmedSession && trimmedSession !== currentSessionName) {
        await onUpdateSessionName(trimmedSession);
        messages.push(`Session renommée en « ${trimmedSession} ».`);
      }

      if (trimmedHost !== currentHostname) {
        const res = await onHotUpdateHostname(trimmedHost, {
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

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Paramètres SIMPLE VM"
      onClick={(e) => {
        if (e.target === e.currentTarget && !dangerModal) onClose();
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
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1">
                  <Tag className="w-3 h-3" />
                  Nom de la session
                </span>
                <input
                  type="text"
                  maxLength={48}
                  value={sessionNameInput}
                  onChange={(e) => setSessionNameInput(e.target.value)}
                  disabled={profileBusy}
                  placeholder="ex. TP Linux"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs focus:outline-none focus:border-[var(--border-strong)] disabled:opacity-50"
                />
              </label>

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
                  placeholder="wss://votre-relais.workers.dev/"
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

          {/* SECTION 4 : Stockage automatique & bascule libre (Drive / Disque PC / Navigateur) */}
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--accent-primary)] flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5" />
              Stockage automatique
            </h3>

            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-4 space-y-3.5">
              <div className="space-y-0.5">
                <p className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                  Espace personnel <code>/home/{currentUsername}</code>
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Basculez librement à tout moment entre votre Google Drive,
                  votre disque PC ou le navigateur — vos fichiers et votre
                  historique Bash suivent automatiquement.
                </p>
              </div>

              {/* Alerte explicite si Drive plein, disque PC plein, quota navigateur saturé ou session expirée */}
              {storageAlert && (
                <div
                  className={`rounded-lg border p-3 text-[11px] space-y-1 ${
                    storageAlert.level === "error"
                      ? "border-red-500/50 bg-red-500/10 text-red-500"
                      : "border-amber-500/50 bg-amber-500/10 text-amber-500"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-bold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {storageAlert.title}
                    </span>
                    <button
                      type="button"
                      onClick={onDismissStorageAlert}
                      className="opacity-70 hover:opacity-100 cursor-pointer"
                      aria-label="Fermer l'alerte stockage"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                  <p className="leading-relaxed opacity-90">
                    {storageAlert.message}
                  </p>
                </div>
              )}

              {/* 1. Google Drive personnel (toujours visible) */}
              <div className="pt-2.5 border-t border-emerald-500/20 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                    <GoogleDriveIcon className="w-4 h-4 shrink-0" />
                    Google Drive (PC &amp; Mobile)
                  </span>
                  {activeStorageMode === "google-drive" &&
                  driveEmail &&
                  !driveNeedsReconnect ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-500">
                      Actif
                    </span>
                  ) : driveEmail && !driveNeedsReconnect ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-neutral-500/15 text-[var(--text-muted)]">
                      En veille
                    </span>
                  ) : !driveConfigured ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500">
                      Clé OAuth requise
                    </span>
                  ) : !pcSyncSupported ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-500">
                      Recommandé
                    </span>
                  ) : null}
                </div>

                {!driveConfigured ? (
                  <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                    Prêt côté serveur — s&apos;active dès que le Client ID OAuth
                    Google Cloud est configuré.
                  </p>
                ) : driveEmail && !driveNeedsReconnect ? (
                  <>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-sky-500 truncate">
                        {driveEmail}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void onSwitchDriveAccount()}
                          disabled={driveBusy}
                          className="text-[11px] text-[var(--accent-primary)] hover:underline cursor-pointer"
                          title="Changer de compte Google Drive"
                        >
                          Changer
                        </button>
                        <button
                          type="button"
                          onClick={onDisconnectDrive}
                          disabled={driveBusy}
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-red-500 cursor-pointer"
                          title="Déconnecter Google Drive"
                        >
                          <CloudOff className="w-3 h-3" />
                          Déconnecter
                        </button>
                      </div>
                    </div>
                    {activeStorageMode === "google-drive" ? (
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Dossier <code className="font-terminal">SIMPLE VM</code>
                        {driveLastSyncedAt
                          ? ` · synchronisé à ${new Date(
                              driveLastSyncedAt
                            ).toLocaleTimeString("fr-FR", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}`
                          : " · synchro auto active"}
                        {driveQuota
                          ? driveQuota.limitBytes > 0 &&
                            driveQuota.percentUsed !== null
                            ? ` · ${formatStorageSize(driveQuota.usageBytes)} / ${formatStorageSize(driveQuota.limitBytes)} (${driveQuota.percentUsed}%)`
                            : ` · ${formatStorageSize(driveQuota.usageBytes)} utilisés`
                          : ""}
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void onConnectDrive()}
                        disabled={driveBusy}
                        className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white px-3 py-2 text-xs font-bold transition-colors cursor-pointer"
                      >
                        <span className="inline-flex items-center justify-center rounded bg-white p-0.5 shrink-0">
                          <GoogleDriveIcon className="w-3.5 h-3.5" />
                        </span>
                        Activer Google Drive pour cette session
                      </button>
                    )}
                    {driveQuota &&
                      driveQuota.percentUsed !== null &&
                      driveQuota.percentUsed >= 90 && (
                        <p className="text-[11px] text-amber-500 font-medium">
                          Attention : votre Google Drive est presque plein (
                          {driveQuota.percentUsed}%).
                        </p>
                      )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => void onConnectDrive()}
                    disabled={driveBusy}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white px-3 py-2 text-xs font-bold transition-colors cursor-pointer"
                  >
                    {driveBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <span className="inline-flex items-center justify-center rounded bg-white p-0.5 shrink-0">
                        <GoogleDriveIcon className="w-3.5 h-3.5" />
                      </span>
                    )}
                    {driveNeedsReconnect && driveEmail
                      ? `Reconnecter Google Drive (${driveEmail})`
                      : "Basculer vers mon Google Drive"}
                  </button>
                )}

                {driveFeedback && (
                  <p className="text-[11px] text-sky-500 bg-[var(--bg-primary)] border border-sky-500/30 rounded-lg px-2.5 py-1.5">
                    {driveFeedback}
                  </p>
                )}
              </div>

              {/* 2. Dossier dédié sur l'ordinateur (toujours visible avec explication claire si Brave/Mobile) */}
              <div className="pt-2.5 border-t border-emerald-500/20 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                    <FolderCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    Disque de l&apos;ordinateur
                  </span>
                  {activeStorageMode === "pc-folder" &&
                  linkedPcFolderLabel &&
                  linkedPcFolderGranted ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                      Actif
                    </span>
                  ) : linkedPcFolderLabel && pcSyncSupported ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-neutral-500/15 text-[var(--text-muted)]">
                      En veille
                    </span>
                  ) : !pcSyncSupported ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500">
                      {pcBlockInfo?.badge || "Bloqué par ce navigateur"}
                    </span>
                  ) : null}
                </div>

                {!pcSyncSupported ? (
                  pcBlockInfo ? (
                    <PcFolderBrowserTip info={pcBlockInfo} compact />
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                      Ce navigateur bloque l&apos;accès direct aux dossiers du
                      PC. Utilisez Google Drive (recommandé) ou Chrome / Edge.
                    </p>
                  )
                ) : linkedPcFolderLabel ? (
                  <>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-emerald-500 truncate font-terminal">
                        {linkedPcFolderLabel}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void onLinkPcFolder()}
                          disabled={pcSyncBusy}
                          className="text-[11px] text-[var(--accent-primary)] hover:underline cursor-pointer"
                        >
                          Changer
                        </button>
                        <button
                          type="button"
                          onClick={() => void onUnlinkPcFolder()}
                          disabled={pcSyncBusy}
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-red-500 cursor-pointer"
                          title="Ne plus enregistrer dans ce dossier PC"
                        >
                          <Unlink className="w-3 h-3" />
                          Délier
                        </button>
                      </div>
                    </div>
                    {activeStorageMode === "pc-folder" &&
                    linkedPcFolderGranted ? (
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Enregistrement direct et rechargement automatiques actifs
                        sur votre disque dur uniquement.
                      </p>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void onReactivatePcFolder()}
                        disabled={pcSyncBusy}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-2 text-xs font-bold cursor-pointer"
                      >
                        {pcSyncBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FolderCheck className="w-3.5 h-3.5" />
                        )}
                        {linkedPcFolderGranted
                          ? "Activer ce dossier PC pour cette session"
                          : "Réactiver l'accès automatique au dossier PC"}
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => void onLinkPcFolder()}
                    disabled={pcSyncBusy}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-[var(--bg-primary)] hover:border-emerald-500 px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    {pcSyncBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FolderPlus className="w-3.5 h-3.5 text-emerald-500" />
                    )}
                    Basculer vers un dossier sur mon ordinateur
                  </button>
                )}

                {pcSyncFeedback && (
                  <p className="text-[11px] text-emerald-500 bg-[var(--bg-primary)] border border-emerald-500/30 rounded-lg px-2.5 py-1.5">
                    {pcSyncFeedback}
                  </p>
                )}
              </div>

              {/* 3. Stockage du navigateur (~2 Go, toujours présent comme socle local hors-ligne) */}
              <div className="pt-2.5 border-t border-emerald-500/20 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-[var(--accent-primary)] shrink-0" />
                    Stockage du navigateur (~2 Go)
                  </span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                    {activeStorageMode === "browser" ? "Actif" : "Secours local"}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Sauvegarde automatique hors-ligne dans OPFS
                  {browserUsageBytes > 0
                    ? ` · ${formatStorageSize(browserUsageBytes)} utilisés${
                        browserQuotaBytes > 0
                          ? ` / ${formatStorageSize(browserQuotaBytes)}`
                          : ""
                      }`
                    : ""}
                  .
                </p>
                {activeStorageMode !== "browser" && (
                  <button
                    type="button"
                    onClick={() => void onSwitchToBrowserOnly()}
                    disabled={pcSyncBusy || driveBusy}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] hover:border-[var(--border-strong)] px-3 py-1.5 text-[11px] font-semibold text-[var(--text-secondary)] transition-colors cursor-pointer"
                  >
                    Basculer sur le navigateur uniquement (~2 Go)
                  </button>
                )}
              </div>

              <div className="pt-2.5 border-t border-emerald-500/20 flex items-center justify-between gap-3">
                <div className="text-[11px] text-[var(--text-muted)]">
                  Sauvegarde auto :{" "}
                  <span className="font-terminal font-semibold text-emerald-500">
                    {lastSavedAt
                      ? new Date(lastSavedAt).toLocaleTimeString("fr-FR", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "Active"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void onSaveSession()}
                  disabled={!vmReady || isSavingSession}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-contrast)] px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
                >
                  {isSavingSession ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  Sauvegarder
                </button>
              </div>
            </div>
          </section>

          {/* SECTION 5 : Réinitialisation & Suppression protégées par confirmation solide */}
          <section className="space-y-3 pb-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-red-500 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              Zone sensible · Réinitialisation
            </h3>

            <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4 space-y-3">
              <p className="text-xs text-[var(--text-muted)]">
                Toute suppression demande une confirmation explicite par saisie de
                votre nom d&apos;utilisateur pour éviter toute perte accidentelle.
              </p>

              <button
                type="button"
                onClick={() => setDangerModal("reset")}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-red-500/50 text-red-500 hover:bg-red-500 hover:text-white px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Réinitialiser ma machine Debian
              </button>

              <button
                type="button"
                onClick={() => setDangerModal("purge")}
                className="w-full inline-flex items-center justify-center gap-1.5 text-[11px] text-[var(--text-muted)] hover:text-red-500 py-1 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                Supprimer tout le stockage local
              </button>
            </div>
          </section>
        </div>
      </aside>

      <ConfirmDeleteSessionModal
        open={dangerModal !== null}
        title={
          dangerModal === "purge"
            ? "Supprimer tout le stockage local ?"
            : "Réinitialiser définitivement cette machine ?"
        }
        description={
          dangerModal === "purge"
            ? `Cette action effacera la session ${currentUsername}@${currentHostname}, tous vos fichiers sauvegardés et le cache local du navigateur.`
            : `Cette action effacera la session ${currentUsername}@${currentHostname} et redémarrera une machine Debian vierge.`
        }
        confirmKeyword={currentUsername}
        pcWorkspaceFolderName={linkedPcWorkspaceName}
        driveConnectedEmail={
          driveEmail && !driveNeedsReconnect ? driveEmail : null
        }
        onCancel={() => setDangerModal(null)}
        onConfirm={async (opts) => {
          const mode = dangerModal;
          setDangerModal(null);
          if (mode === "purge") {
            await onPurgeAllCache(opts);
          } else {
            await onResetMachine(opts);
            onClose();
          }
        }}
      />
    </div>
  );
}
