"use client";

import { RefreshCw, X } from "lucide-react";
import { usePwa } from "@/components/pwa/PwaContext";

export function PwaUpdateBanner() {
  const { updateAvailable, applyUpdate, dismissUpdate } = usePwa();

  if (!updateAvailable) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-12 right-4 z-[80] max-w-sm rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-2xl px-4 py-3 flex items-center gap-3"
    >
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold leading-tight">
          Nouvelle version disponible
        </p>
        <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
          Actualisez quand vous êtes prêt pour profiter des dernières
          améliorations.
        </p>
      </div>
      <button
        type="button"
        onClick={applyUpdate}
        className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        Actualiser
      </button>
      <button
        type="button"
        onClick={dismissUpdate}
        aria-label="Masquer la notification de mise à jour"
        className="shrink-0 p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
