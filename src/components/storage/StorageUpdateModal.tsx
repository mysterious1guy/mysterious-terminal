"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  FolderCheck,
  FolderPlus,
  HardDrive,
  Loader2,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  getWorkspaceFolderName,
  isPcFolderSyncSupported,
  pickAndLinkPcFolder,
  type LinkedPcFolderInfo,
} from "@/lib/storage/pc-folder-sync";

const STORAGE_NOTICE_KEY = "mt_storage_update_notice_v2";

interface StorageUpdateModalProps {
  username: string;
  alreadyLinkedFolder: LinkedPcFolderInfo | null;
  onLinkedFolder?: (info: LinkedPcFolderInfo) => void;
}

export function StorageUpdateModal({
  username,
  alreadyLinkedFolder,
  onLinkedFolder,
}: StorageUpdateModalProps) {
  const [open, setOpen] = useState(false);
  const [pcSupported, setPcSupported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkedNow, setLinkedNow] = useState<LinkedPcFolderInfo | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setPcSupported(isPcFolderSyncSupported());
    try {
      const seen = window.localStorage.getItem(STORAGE_NOTICE_KEY);
      if (!seen && !alreadyLinkedFolder) {
        setOpen(true);
      }
    } catch {
      // Ignore storage errors
    }
  }, [alreadyLinkedFolder]);

  const dismiss = () => {
    try {
      window.localStorage.setItem(STORAGE_NOTICE_KEY, "1");
    } catch {
      // Ignore
    }
    setOpen(false);
  };

  const handleAcceptPcFolder = async () => {
    setError(null);
    setBusy(true);
    try {
      const info = await pickAndLinkPcFolder(username);
      if (!info) return;
      setLinkedNow(info);
      onLinkedFolder?.(info);
      try {
        window.localStorage.setItem(STORAGE_NOTICE_KEY, "1");
      } catch {
        // Ignore
      }
      window.setTimeout(() => setOpen(false), 1400);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Impossible d'autoriser ce dossier."
      );
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const folderPreview = getWorkspaceFolderName(username);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Mise à jour du stockage durable SIMPLE VM"
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
              <HardDrive className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold tracking-tight">
                Nouveau : Stockage durable activé
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                100 % automatique · vos fichiers vous suivent partout
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismiss}
            className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] cursor-pointer"
            aria-label="Fermer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {linkedNow ? (
            <div className="py-4 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                <FolderCheck className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold">
                  Dossier <code className="font-terminal">{linkedNow.workspaceFolderName}</code> prêt !
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  Tous vos fichiers et votre historique seront désormais enregistrés
                  et rechargés automatiquement sur votre ordinateur.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-2.5 text-xs text-[var(--text-secondary)] leading-relaxed">
                <p>
                  Le problème d&apos;espace disque est <strong>résolu</strong> :
                  votre répertoire personnel Linux est désormais séparé du système
                  Debian et s&apos;adapte automatiquement à l&apos;espace disponible
                  sur votre appareil (dossier dédié sur PC ou stockage local navigateur
                  sur mobile).
                </p>
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-1.5">
                  <p className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    Sauvegarde &amp; restauration 100 % automatiques
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    À chaque redémarrage et à chaque mise à jour de SIMPLE VM, vous
                    retrouvez automatiquement tous vos fichiers, projets et votre
                    historique de commandes — sans rien avoir à exporter manuellement.
                  </p>
                </div>
              </div>

              {pcSupported ? (
                <div className="space-y-3 pt-1">
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    Voulez-vous autoriser SIMPLE VM à créer un répertoire dédié{" "}
                    <code className="font-terminal font-semibold text-[var(--text-primary)]">
                      {folderPreview}
                    </code>{" "}
                    sur votre ordinateur ? Vos travaux s&apos;enregistreront alors
                    directement sur votre disque dur en toute fluidité.
                  </p>

                  {error && (
                    <p className="text-xs text-red-500 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
                      {error}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAcceptPcFolder()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-4 py-3 text-xs font-bold shadow-sm transition-colors cursor-pointer"
                  >
                    {busy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FolderPlus className="w-4 h-4" />
                    )}
                    Choisir l&apos;emplacement sur mon ordinateur
                  </button>

                  <button
                    type="button"
                    onClick={dismiss}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)] px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors cursor-pointer"
                  >
                    Utiliser le stockage automatique du navigateur
                  </button>
                </div>
              ) : (
                <div className="space-y-3 pt-1">
                  <p className="text-[11px] text-[var(--text-muted)] leading-relaxed flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    <span>
                      Sur cet appareil/navigateur, la sauvegarde automatique intégrée
                      est déjà active.{" "}
                      <span className="hidden sm:inline">
                        (Sur PC, Google Chrome ou Microsoft Edge permettent en plus de
                        lier directement un dossier de votre disque dur.)
                      </span>
                    </span>
                  </p>
                  <button
                    type="button"
                    onClick={dismiss}
                    className="w-full rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] px-4 py-2.5 text-xs font-bold transition-colors cursor-pointer"
                  >
                    Parfait, continuer
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
