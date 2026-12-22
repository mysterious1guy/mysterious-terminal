"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "./ThemeContext";

interface ThemeToggleButtonProps {
  compact?: boolean;
}

export function ThemeToggleButton({ compact = false }: ThemeToggleButtonProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
      title={
        isDark
          ? "Passer au thème clair (Bleu foncé & Blanc)"
          : "Passer au thème sombre (Rouge & Noir)"
      }
      aria-label="Changer de thème"
    >
      {isDark ? (
        <>
          <Sun className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
          {!compact && <span className="hidden sm:inline">Clair</span>}
        </>
      ) : (
        <>
          <Moon className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
          {!compact && <span className="hidden sm:inline">Sombre</span>}
        </>
      )}
    </button>
  );
}
