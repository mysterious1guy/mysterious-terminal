"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  FolderPlus,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
} from "lucide-react";
import {
  detectPcFolderBlockInfo,
  type PcFolderBlockInfo,
} from "@/lib/storage/pc-folder-sync";
import { PcFolderBrowserTip } from "@/components/storage/PcFolderBrowserTip";
import { GoogleDriveIcon } from "@/components/storage/GoogleDriveIcon";
import type { StorageAlertState } from "@/types/vm";

interface StorageFullModalProps {
  open: boolean;
  alert: StorageAlertState | null;
  driveConfigured: boolean;
  driveEmail: string | null;
  pcSyncSupported: boolean;
  linkedPcFolderLabel: string | null;
  driveBusy: boolean;
  pcSyncBusy: boolean;
  onChooseDrive: () => Promise<void>;
  onChoosePcFolder: () => Promise<void>;
  onChooseBrowser: () => Promise<void>;
  onUnlockToFreeSpace: () => Promise<void>;
  onRetrySave: () => Promise<void>;
}

export function StorageFullModal({
  open,
  alert,
  driveConfigured,
  driveEmail,
  pcSyncSupported,
  linkedPcFolderLabel,
  driveBusy,
  pcSyncBusy,
  onChooseDrive,
  onChoosePcFolder,
  onChooseBrowser,
  onUnlockToFreeSpace,
  onRetrySave,
}: StorageFullModalProps) {
  const [pcBlockInfo, setPcBlockInfo] = useState<PcFolderBlockInfo | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  useEffect(() => {
    if (open && !pcSyncSupported) {
      void detectPcFolderBlockInfo().then((info) => setPcBlockInfo(info));
    }
  }, [open, pcSyncSupported]);

  if (!open || !alert) return null;

  const isBrowserFull = alert.code === "BROWSER_FULL";
  const isDriveFull = alert.code === "DRIVE_FULL";
  const isDiskFull = alert.code === "DISK_FULL";
  const anyBusy = driveBusy || pcSyncBusy || unlocking;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-label="Stockage plein — choisissez une solution pour continuer"
    >
      <div className="w-full max-w-md rounded-2xl border border-red-500/50 bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* En-tête rouge explicite */}
        <div className="px-5 py-4 border-b border-red-500/30 bg-red-500/10 flex items-start gap-3 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-red-500/20 text-red-500 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-extrabold tracking-tight text-red-500">
              {alert.title}
            </h2>
            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
              Pour protéger vos données, <code>/home</code> a été passé en{" "}
              <strong>lecture seule</strong> dans le terminal (aucune création de
              fichier tant que le stockage n&apos;est pas rétabli).
            </p>
          </div>
        </div>

        {/* Options de bascule immédiates selon la cause */}
        <div className="p-5 space-y-3 overflow-y-auto">
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            {alert.message}
          </p>

          {/* Proposer Google Drive si Navigateur plein ou Disque PC plein */}
          {(isBrowserFull || isDiskFull) && driveConfigured && (
            <button
              type="button"
              disabled={anyBusy}
              onClick={() => void onChooseDrive()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white px-4 py-2.5 text-xs font-bold shadow-sm transition-colors cursor-pointer"
            >
              {driveBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <span className="inline-flex items-center justify-center rounded bg-white p-0.5 shrink-0">
                  <GoogleDriveIcon className="w-3.5 h-3.5" />
                </span>
              )}
              {driveEmail
                ? `Continuer sur mon Google Drive (${driveEmail})`
                : "Basculer vers mon Google Drive (PC & Mobile)"}
            </button>
          )}

          {/* Proposer Disque PC si Navigateur plein, Drive plein, ou changer de disque PC */}
          {pcSyncSupported ? (
            <button
              type="button"
              disabled={anyBusy}
              onClick={() => void onChoosePcFolder()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-4 py-2.5 text-xs font-bold shadow-sm transition-colors cursor-pointer"
            >
              {pcSyncBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FolderPlus className="w-4 h-4" />
              )}
              {isDiskFull
                ? "Choisir un autre dossier / disque sur mon PC"
                : linkedPcFolderLabel
                  ? `Continuer sur mon PC (${linkedPcFolderLabel})`
                  : "Basculer vers un dossier sur mon ordinateur"}
            </button>
          ) : pcBlockInfo ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-3">
              <PcFolderBrowserTip info={pcBlockInfo} compact />
            </div>
          ) : null}

          {/* Si Drive plein : lien direct vers le gestionnaire de quota Google + Réessayer */}
          {isDriveFull && (
            <div className="grid grid-cols-2 gap-2">
              <a
                href="https://drive.google.com/drive/quota"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-500 px-3 py-2 text-xs font-semibold transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Gérer Google Drive
              </a>
              <button
                type="button"
                disabled={anyBusy}
                onClick={() => void onRetrySave()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)] px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Réessayer
              </button>
            </div>
          )}

          {/* Si Drive ou Disque PC plein : proposer le repli vers le navigateur (~2 Go) */}
          {(isDriveFull || isDiskFull) && (
            <button
              type="button"
              disabled={anyBusy}
              onClick={() => void onChooseBrowser()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)] px-4 py-2.5 text-xs font-semibold transition-colors cursor-pointer"
            >
              <HardDrive className="w-4 h-4 text-[var(--accent-primary)]" />
              Continuer sur le stockage navigateur (~2 Go)
            </button>
          )}

          {/* Option toujours disponible : déverrouiller temporairement pour supprimer de gros fichiers */}
          <div className="pt-2 border-t border-[var(--border-subtle)]">
            <button
              type="button"
              disabled={anyBusy}
              onClick={async () => {
                setUnlocking(true);
                try {
                  await onUnlockToFreeSpace();
                } finally {
                  setUnlocking(false);
                }
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
            >
              {unlocking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              Déverrouiller pour supprimer des fichiers lourds (rm)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
