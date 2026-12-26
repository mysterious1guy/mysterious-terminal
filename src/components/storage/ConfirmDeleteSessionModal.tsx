"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, Trash2, X } from "lucide-react";

interface ConfirmDeleteSessionModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmKeyword: string;
  pcWorkspaceFolderName?: string | null;
  driveConnectedEmail?: string | null;
  onCancel: () => void;
  onConfirm: (options: {
    deletePcFolder: boolean;
    deleteDriveBackup: boolean;
  }) => Promise<void> | void;
}

export function ConfirmDeleteSessionModal({
  open,
  title,
  description,
  confirmKeyword,
  pcWorkspaceFolderName,
  driveConnectedEmail,
  onCancel,
  onConfirm,
}: ConfirmDeleteSessionModalProps) {
  const [typed, setTyped] = useState("");
  const [deletePcFolder, setDeletePcFolder] = useState(Boolean(pcWorkspaceFolderName));
  const [deleteDriveBackup, setDeleteDriveBackup] = useState(
    Boolean(driveConnectedEmail)
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setTyped("");
      setDeletePcFolder(Boolean(pcWorkspaceFolderName));
      setDeleteDriveBackup(Boolean(driveConnectedEmail));
      setBusy(false);
    }
  }, [open, pcWorkspaceFolderName, driveConnectedEmail]);

  if (!open) return null;

  const expected = confirmKeyword.trim();
  const matches = typed.trim().toLowerCase() === expected.toLowerCase();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    try {
      await onConfirm({
        deletePcFolder: Boolean(pcWorkspaceFolderName && deletePcFolder),
        deleteDriveBackup: Boolean(driveConnectedEmail && deleteDriveBackup),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md rounded-2xl border border-red-500/40 bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-red-500/25 bg-red-500/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-red-500">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h2 className="text-sm font-extrabold tracking-tight">{title}</h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] cursor-pointer"
            aria-label="Annuler"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            {description}
          </p>

          {pcWorkspaceFolderName && (
            <label className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/5 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={deletePcFolder}
                onChange={(e) => setDeletePcFolder(e.target.checked)}
                className="mt-0.5 accent-red-600"
              />
              <span className="text-xs text-[var(--text-primary)] leading-relaxed">
                Supprimer également le dossier de travail{" "}
                <code className="font-terminal font-bold">{pcWorkspaceFolderName}</code>{" "}
                sur mon ordinateur.
              </span>
            </label>
          )}

          {driveConnectedEmail && (
            <label className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/5 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={deleteDriveBackup}
                onChange={(e) => setDeleteDriveBackup(e.target.checked)}
                className="mt-0.5 accent-red-600"
              />
              <span className="text-xs text-[var(--text-primary)] leading-relaxed">
                Supprimer également ma sauvegarde dans Google Drive (
                <code className="font-terminal font-bold">SIMPLE VM</code> ·{" "}
                {driveConnectedEmail}).
              </span>
            </label>
          )}

          <label className="block space-y-1.5">
            <span className="text-xs text-[var(--text-secondary)]">
              Pour confirmer cette suppression définitive, tapez{" "}
              <code className="font-terminal font-bold text-red-500 px-1.5 py-0.5 rounded bg-red-500/10">
                {expected}
              </code>{" "}
              ci-dessous :
            </span>
            <input
              type="text"
              autoFocus
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={expected}
              disabled={busy}
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3.5 py-2.5 text-sm font-terminal focus:outline-none focus:border-red-500"
            />
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:border-[var(--border-strong)] px-4 py-2 text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={!matches || busy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed text-white px-4 py-2 text-xs font-bold transition-colors cursor-pointer"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              Supprimer définitivement
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
