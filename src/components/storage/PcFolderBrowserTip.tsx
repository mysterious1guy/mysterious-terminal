"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { GoogleDriveIcon } from "@/components/storage/GoogleDriveIcon";
import type { PcFolderBlockInfo } from "@/lib/storage/pc-folder-sync";

interface PcFolderBrowserTipProps {
  info: PcFolderBlockInfo;
  onUseDrive?: () => void;
  driveAvailable?: boolean;
  compact?: boolean;
}

export function PcFolderBrowserTip({
  info,
  onUseDrive,
  driveAvailable = false,
  compact = false,
}: PcFolderBrowserTipProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyFlag = async () => {
    if (!info.copyableFlagUrl) return;
    try {
      await navigator.clipboard.writeText(info.copyableFlagUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      // Fallback textarea si clipboard bloqué
      try {
        const ta = document.createElement("textarea");
        ta.value = info.copyableFlagUrl;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2400);
      } catch {
        // Ignore
      }
    }
  };

  return (
    <div className={compact ? "space-y-2" : "space-y-2.5"}>
      <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
        {info.explanation}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {info.copyableFlagUrl && (
          <button
            type="button"
            onClick={() => void handleCopyFlag()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 shrink-0" />
                Lien copié ! Collez-le dans un onglet Brave
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 shrink-0" />
                {info.copyLabel || "Copier le lien d'activation"}
              </>
            )}
          </button>
        )}

        {driveAvailable && onUseDrive && (
          <button
            type="button"
            onClick={onUseDrive}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white px-2.5 py-1.5 text-[11px] font-bold transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center justify-center rounded bg-white p-0.5 shrink-0">
              <GoogleDriveIcon className="w-3.5 h-3.5" />
            </span>
            Utiliser Google Drive à la place
          </button>
        )}
      </div>
    </div>
  );
}
