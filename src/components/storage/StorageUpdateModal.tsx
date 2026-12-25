"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cloud,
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
  getWorkspaceFolderName,
  isPcFolderSyncSupported,
  pickAndLinkPcFolder,
  type LinkedPcFolderInfo,
} from "@/lib/storage/pc-folder-sync";

const STORAGE_CHOICE_KEY = "mt_storage_choice_v2";

interface StorageUpdateModalProps {
  username: string;
  returnPath?: string;
  alreadyLinkedFolder: LinkedPcFolderInfo | null;
  alreadyConnectedDrive: GoogleDriveConnectionState | null;
  onLinkedFolder?: (info: LinkedPcFolderInfo) => void;
  onConnectedDrive?: (conn: GoogleDriveConnectionState) => void;
}

export function StorageUpdateModal({
  username,
  returnPath = "/",
  alreadyLinkedFolder,
  alreadyConnectedDrive,
  onLinkedFolder,
  onConnectedDrive,
}: StorageUpdateModalProps) {
  const [open, setOpen] = useState(false);
  const [pcSupported, setPcSupported] = useState(false);
  const [driveConfigured, setDriveConfigured] = useState(false);
  const [busyMode, setBusyMode] = useState<null | "pc" | "drive">(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setPcSupported(isPcFolderSyncSupported());
    setDriveConfigured(isGoogleDriveConfigured());
    try {
      const choice = window.localStorage.getItem(STORAGE_CHOICE_KEY);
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
  }, [alreadyConnectedDrive, alreadyLinkedFolder]);

  const chooseBrowserStorage = () => {
    try {
      window.localStorage.setItem(STORAGE_CHOICE_KEY, "browser-2gb");
    } catch {
      // Ignore
    }
    setOpen(false);
  };

  const handleAcceptDrive = async () => {
    setError(null);
    setBusyMode("drive");
    try {
      const res = await connectGoogleDrive(returnPath);
      if (res.redirected) return;
      if (res.cancelled) return;
      if (!res.ok || !res.connection) {
        setError(res.error || "Impossible de connecter Google Drive.");
        return;
      }
      try {
        window.localStorage.setItem(STORAGE_CHOICE_KEY, "google-drive");
      } catch {
        // Ignore
      }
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
    setBusyMode("pc");
    try {
      const info = await pickAndLinkPcFolder(username);
      if (!info) return;
      onLinkedFolder?.(info);
      try {
        window.localStorage.setItem(STORAGE_CHOICE_KEY, "pc-folder");
      } catch {
        // Ignore
      }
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

              {/* Option A : Google Drive personnel (PC + Téléphone + tous navigateurs, 15 Go gratuits) */}
              {driveConfigured && (
                <div className="rounded-xl border border-sky-500/45 bg-sky-500/5 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                      <Cloud className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                      Mon Google Drive personnel
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-500">
                      PC &amp; Mobile
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                    Enregistre automatiquement vos fichiers et votre historique
                    dans un dossier <strong>SIMPLE VM</strong> sur votre propre
                    Google Drive (15 Go). Retrouvez votre travail sur n&apos;importe
                    quel PC ou téléphone.
                  </p>
                  <button
                    type="button"
                    disabled={busyMode !== null}
                    onClick={() => void handleAcceptDrive()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white px-4 py-2.5 text-xs font-bold shadow-sm transition-colors cursor-pointer"
                  >
                    {busyMode === "drive" ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Cloud className="w-4 h-4" />
                    )}
                    Connecter mon Google Drive
                  </button>
                </div>
              )}

              {/* Option B : Dossier dédié sur l'ordinateur (Chrome / Edge / Opera PC) */}
              {pcSupported && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      Dossier dédié sur votre ordinateur
                    </span>
                    {!driveConfigured && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                        Recommandé
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                    Crée automatiquement le répertoire{" "}
                    <code className="font-terminal font-semibold text-[var(--text-primary)]">
                      {folderPreview}
                    </code>{" "}
                    sur votre disque dur : enregistrement direct et conservation
                    même si le navigateur est vidé.
                  </p>
                  <button
                    type="button"
                    disabled={busyMode !== null}
                    onClick={() => void handleAcceptPcFolder()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-4 py-2.5 text-xs font-bold shadow-sm transition-colors cursor-pointer"
                  >
                    {busyMode === "pc" ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FolderPlus className="w-4 h-4" />
                    )}
                    Choisir un dossier sur mon ordinateur
                  </button>
                </div>
              )}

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
