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
  getWorkspaceFolderName,
  isPcFolderSyncSupported,
  pickAndLinkPcFolder,
  type LinkedPcFolderInfo,
} from "@/lib/storage/pc-folder-sync";

const STORAGE_CHOICE_KEY = "mt_storage_choice_v2";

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
      const choice = window.localStorage.getItem(STORAGE_CHOICE_KEY);
      if (!choice && !alreadyLinkedFolder) {
        setOpen(true);
      }
    } catch {
      // Ignore storage errors
    }
  }, [alreadyLinkedFolder]);

  const chooseBrowserStorage = () => {
    try {
      window.localStorage.setItem(STORAGE_CHOICE_KEY, "browser-2gb");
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
        window.localStorage.setItem(STORAGE_CHOICE_KEY, "pc-folder");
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-label="Choisir votre mode de stockage durable SIMPLE VM"
    >
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)] flex items-center gap-2.5">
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
                  Le problème de stockage est <strong>résolu</strong> : votre
                  répertoire personnel Linux est désormais indépendant du système
                  Debian, avec sauvegarde et restauration <strong>100 % automatiques</strong>{" "}
                  à chaque redémarrage et mise à jour.
                </p>
              </div>

              {pcSupported ? (
                <div className="space-y-3">
                  {/* Option 1 : Dossier réel sur le PC */}
                  <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        Dossier dédié sur votre ordinateur
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                        Recommandé
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                      Crée automatiquement le répertoire{" "}
                      <code className="font-terminal font-semibold text-[var(--text-primary)]">
                        {folderPreview}
                      </code>{" "}
                      sur votre disque dur : enregistrement direct, capacité de
                      votre disque et conservation même si le navigateur est vidé.
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAcceptPcFolder()}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-4 py-2.5 text-xs font-bold shadow-sm transition-colors cursor-pointer"
                    >
                      {busy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <FolderPlus className="w-4 h-4" />
                      )}
                      Choisir un dossier sur mon ordinateur
                    </button>
                  </div>

                  {error && (
                    <p className="text-xs text-red-500 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
                      {error}
                    </p>
                  )}

                  {/* Option 2 : Stockage du navigateur (~2 Go) */}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={chooseBrowserStorage}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)] px-4 py-3 text-left transition-colors cursor-pointer space-y-0.5"
                  >
                    <span className="block text-xs font-bold text-[var(--text-primary)]">
                      Utiliser le stockage du navigateur (~2 Go)
                    </span>
                    <span className="block text-[11px] text-[var(--text-muted)]">
                      Sauvegarde automatique dans votre navigateur (environ 2 Go),
                      sans créer de dossier sur votre disque dur.
                    </span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3 pt-1">
                  <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-3.5 space-y-1.5">
                    <p className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                      Stockage automatique du navigateur (~2 Go)
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                      Vos fichiers et votre historique Bash sont sauvegardés
                      automatiquement dans votre navigateur (environ 2 Go sur cet
                      appareil).{" "}
                      <span className="hidden sm:inline">
                        Pour enregistrer directement dans un dossier de votre disque
                        dur, ouvrez SIMPLE VM sur Chrome ou Edge sur PC.
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={chooseBrowserStorage}
                    className="w-full rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] px-4 py-2.5 text-xs font-bold transition-colors cursor-pointer"
                  >
                    Activer le stockage du navigateur (~2 Go)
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
