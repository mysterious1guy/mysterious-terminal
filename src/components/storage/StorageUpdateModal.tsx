"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  FolderCheck,
  FolderPlus,
  HardDrive,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import {
  connectGoogleDrive,
  isGoogleDriveConfigured,
  type GoogleDriveConnectionState,
} from "@/lib/storage/google-drive-sync";
import {
  detectPcFolderBlockInfo,
  getWorkspaceFolderName,
  isPcFolderSyncSupported,
  pickAndLinkPcFolder,
  type LinkedPcFolderInfo,
  type PcFolderBlockInfo,
} from "@/lib/storage/pc-folder-sync";
import { PcFolderBrowserTip } from "@/components/storage/PcFolderBrowserTip";
import { GoogleDriveIcon } from "@/components/storage/GoogleDriveIcon";
import {
  loadStoredStorageChoice,
  saveStoredStorageChoice,
} from "@/lib/vm/session-intent";

interface StorageUpdateModalProps {
  username: string;
  returnPath?: string;
  enabled?: boolean;
  alreadyLinkedFolder: LinkedPcFolderInfo | null;
  alreadyConnectedDrive: GoogleDriveConnectionState | null;
  onLinkedFolder?: (info: LinkedPcFolderInfo) => void;
  onConnectedDrive?: (conn: GoogleDriveConnectionState) => void;
}

export function StorageUpdateModal({
  username,
  returnPath = "/",
  enabled = true,
  alreadyLinkedFolder,
  alreadyConnectedDrive,
  onLinkedFolder,
  onConnectedDrive,
}: StorageUpdateModalProps) {
  const [open, setOpen] = useState(false);
  const [pcSupported, setPcSupported] = useState(false);
  const [pcBlockInfo, setPcBlockInfo] = useState<PcFolderBlockInfo | null>(null);
  const [driveConfigured, setDriveConfigured] = useState(false);
  const [busyMode, setBusyMode] = useState<null | "pc" | "drive">(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !enabled) return;
    const pcOk = isPcFolderSyncSupported();
    setPcSupported(pcOk);
    if (!pcOk) {
      void detectPcFolderBlockInfo().then((info) => setPcBlockInfo(info));
    }
    setDriveConfigured(isGoogleDriveConfigured());
    try {
      const choice = loadStoredStorageChoice();
      const hasDurable = Boolean(
        alreadyLinkedFolder ||
          (alreadyConnectedDrive && !alreadyConnectedDrive.needsReconnect)
      );
      if (!choice && !hasDurable) {
        setOpen(true);
      }
    } catch {
      // Ignore storage errors
    }
  }, [alreadyConnectedDrive, alreadyLinkedFolder, enabled]);

  const chooseBrowserStorage = () => {
    saveStoredStorageChoice("browser");
    setOpen(false);
  };

  const handleAcceptDrive = async () => {
    setError(null);
    if (!driveConfigured) {
      setError(
        "Google Drive sera activé dès l'ajout de la clé OAuth Google Cloud. Choisissez votre dossier PC ou le stockage du navigateur (~2 Go) en attendant."
      );
      return;
    }
    setBusyMode("drive");
    try {
      const res = await connectGoogleDrive(returnPath);
      if (res.redirected) return;
      if (res.cancelled) return;
      if (!res.ok || !res.connection) {
        setError(res.error || "Impossible de connecter Google Drive.");
        return;
      }
      saveStoredStorageChoice("google-drive");
      onConnectedDrive?.(res.connection);
      setSuccessMsg(
        `Google Drive connecté (${res.connection.email || "compte vérifié"}) ! Vos fichiers seront sauvegardés et restaurés automatiquement dans le dossier « SIMPLE VM ».`
      );
      window.setTimeout(() => setOpen(false), 1500);
    } finally {
      setBusyMode(null);
    }
  };

  const handleAcceptPcFolder = async () => {
    setError(null);
    if (!pcSupported) {
      setError(
        "Ce navigateur bloque l'accès direct aux dossiers du PC (Brave par défaut, Safari, Firefox ou mobile). Utilisez Chrome/Edge sur PC ou activez brave://flags/#file-system-access-api dans Brave."
      );
      return;
    }
    setBusyMode("pc");
    try {
      const info = await pickAndLinkPcFolder(username);
      if (!info) return;
      onLinkedFolder?.(info);
      saveStoredStorageChoice("pc-folder");
      setSuccessMsg(
        `Dossier « ${info.workspaceFolderName} » prêt ! Tous vos fichiers et votre historique seront enregistrés et rechargés automatiquement sur votre ordinateur.`
      );
      window.setTimeout(() => setOpen(false), 1400);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Impossible d'autoriser ce dossier."
      );
    } finally {
      setBusyMode(null);
    }
  };

  if (!open) return null;

  const folderPreview = getWorkspaceFolderName(username);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-label="Choisir votre mode de stockage durable SIMPLE VM"
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] flex items-center gap-2.5 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
            <HardDrive className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold tracking-tight">
              Mise à jour : Choisissez votre stockage
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              100 % automatique · choix requis pour continuer
            </p>
          </div>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto">
          {successMsg ? (
            <div className="py-4 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                <FolderCheck className="w-6 h-6" />
              </div>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {successMsg}
              </p>
            </div>
          ) : (
            <>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                Votre répertoire personnel Linux est désormais indépendant du
                système Debian, avec sauvegarde et restauration{" "}
                <strong>100 % automatiques</strong> à chaque redémarrage et mise
                à jour.
              </p>

              {/* Option A : Google Drive personnel (toujours visible, actif dès configuration OAuth) */}
              <div
                className={`rounded-xl border p-3.5 space-y-2.5 ${
                  driveConfigured
                    ? "border-sky-500/45 bg-sky-500/5"
                    : "border-[var(--border-subtle)] bg-[var(--bg-secondary)]/60 opacity-85"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                    <GoogleDriveIcon className="w-4 h-4 shrink-0" />
                    Mon Google Drive personnel
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      driveConfigured
                        ? "bg-sky-500/15 text-sky-500"
                        : "bg-amber-500/15 text-amber-500"
                    }`}
                  >
                    {driveConfigured
                      ? !pcSupported
                        ? "Recommandé · PC & Mobile"
                        : "PC & Mobile"
                      : "Clé OAuth requise"}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                  {driveConfigured
                    ? "Enregistre automatiquement vos fichiers et votre historique dans un dossier SIMPLE VM sur votre propre Google Drive. Retrouvez votre travail sur n'importe quel PC ou téléphone."
                    : "Synchronisation Google Drive prête — en attente de l'activation de la clé OAuth Google Cloud."}
                </p>
                <button
                  type="button"
                  disabled={busyMode !== null || !driveConfigured}
                  onClick={() => void handleAcceptDrive()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-45 text-white px-4 py-2.5 text-xs font-bold shadow-sm transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  {busyMode === "drive" ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <span className="inline-flex items-center justify-center rounded bg-white p-0.5 shrink-0">
                      <GoogleDriveIcon className="w-3.5 h-3.5" />
                    </span>
                  )}
                  {driveConfigured
                    ? "Connecter mon Google Drive"
                    : "Google Drive (en cours d'activation)"}
                </button>
              </div>

              {/* Option B : Dossier dédié sur l'ordinateur (toujours visible avec explication claire si bloqué par Brave/Mobile) */}
              <div
                className={`rounded-xl border p-3.5 space-y-2.5 ${
                  pcSupported
                    ? "border-emerald-500/40 bg-emerald-500/5"
                    : "border-[var(--border-subtle)] bg-[var(--bg-secondary)]/60 opacity-85"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    Dossier dédié sur votre ordinateur
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      pcSupported
                        ? "bg-emerald-500/15 text-emerald-500"
                        : "bg-amber-500/15 text-amber-500"
                    }`}
                  >
                    {pcSupported
                      ? "Recommandé PC"
                      : pcBlockInfo?.badge || "Chrome / Edge PC"}
                  </span>
                </div>
                {pcSupported ? (
                  <>
                    <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                      Crée automatiquement le répertoire{" "}
                      <code className="font-terminal font-semibold text-[var(--text-primary)]">
                        {folderPreview}
                      </code>{" "}
                      sur votre disque dur : enregistrement direct et
                      conservation même si le navigateur est vidé.
                    </p>
                    <button
                      type="button"
                      disabled={busyMode !== null}
                      onClick={() => void handleAcceptPcFolder()}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white px-4 py-2.5 text-xs font-bold shadow-sm transition-colors cursor-pointer"
                    >
                      {busyMode === "pc" ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <FolderPlus className="w-4 h-4" />
                      )}
                      Choisir un dossier sur mon ordinateur
                    </button>
                  </>
                ) : pcBlockInfo ? (
                  <PcFolderBrowserTip info={pcBlockInfo} compact />
                ) : (
                  <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                    Indisponible sur ce navigateur. Utilisez Google Drive
                    ci-dessus ou Chrome / Edge sur PC.
                  </p>
                )}
              </div>

              {error && (
                <p className="text-xs text-red-500 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
                  {error}
                </p>
              )}

              {/* Option C : Stockage du navigateur (~2 Go) */}
              <button
                type="button"
                disabled={busyMode !== null}
                onClick={chooseBrowserStorage}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)] px-4 py-3 text-left transition-colors cursor-pointer space-y-1"
              >
                <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  Utiliser le stockage du navigateur (~2 Go)
                </span>
                <span className="block text-[11px] text-[var(--text-muted)] leading-relaxed">
                  Sauvegarde automatique dans votre navigateur (environ 2 Go),
                  sans compte ni dossier externe.
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
