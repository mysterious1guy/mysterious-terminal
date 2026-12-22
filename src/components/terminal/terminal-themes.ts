import type { ITheme } from "@xterm/xterm";
import type { AppThemeMode } from "@/types/vm";

/**
 * Palette fidèle à un vrai terminal Debian 12 (Tango / GNOME Terminal classique)
 * pour des captures d'écran de TP indiscernables d'une machine physique Debian.
 */
export const DEBIAN_CLASSIC_XTERM_THEME: ITheme = {
  background: "#081429",
  foreground: "#e6edf7",
  cursor: "#5cc8ff",
  cursorAccent: "#081429",
  selectionBackground: "rgba(92, 200, 255, 0.28)",
  selectionForeground: "#ffffff",
  black: "#2e3436",
  red: "#cc0000",
  green: "#4e9a06",
  yellow: "#c4a000",
  blue: "#3465a4",
  magenta: "#75507b",
  cyan: "#06989a",
  white: "#d3d7cf",
  brightBlack: "#555753",
  brightRed: "#ef2929",
  brightGreen: "#8ae234",
  brightYellow: "#fce94f",
  brightBlue: "#729fcf",
  brightMagenta: "#ad7fa8",
  brightCyan: "#34e2e2",
  brightWhite: "#eeeeec",
};

/**
 * Palette synchronisée Thème Clair (Bleu foncé & Blanc) si l'utilisateur
 * désactive l'option "Conserver le fond classique Debian".
 */
export const LIGHT_SYNC_XTERM_THEME: ITheme = {
  background: "#f8fafc",
  foreground: "#0f172a",
  cursor: "#0d2b6b",
  cursorAccent: "#f8fafc",
  selectionBackground: "rgba(13, 43, 107, 0.22)",
  selectionForeground: "#0f172a",
  black: "#0f172a",
  red: "#b91c1c",
  green: "#15803d",
  yellow: "#a16207",
  blue: "#1d4ed8",
  magenta: "#6d28d9",
  cyan: "#0e7490",
  white: "#cbd5e1",
  brightBlack: "#475569",
  brightRed: "#dc2626",
  brightGreen: "#16a34a",
  brightYellow: "#ca8a04",
  brightBlue: "#2563eb",
  brightMagenta: "#7c3aed",
  brightCyan: "#0891b2",
  brightWhite: "#ffffff",
};

/**
 * Palette synchronisée Thème Sombre (Rouge & Noir) si l'utilisateur
 * désactive l'option "Conserver le fond classique Debian".
 */
export const DARK_SYNC_XTERM_THEME: ITheme = {
  background: "#070709",
  foreground: "#f5e6e8",
  cursor: "#ef4444",
  cursorAccent: "#070709",
  selectionBackground: "rgba(220, 38, 38, 0.35)",
  black: "#181012",
  red: "#dc2626",
  green: "#4ade80",
  yellow: "#facc15",
  blue: "#60a5fa",
  magenta: "#f472b6",
  cyan: "#22d3ee",
  white: "#e5d5d7",
  brightBlack: "#73585c",
  brightRed: "#f87171",
  brightGreen: "#86efac",
  brightYellow: "#fde047",
  brightBlue: "#93c5fd",
  brightMagenta: "#f9a8d4",
  brightCyan: "#67e8f9",
  brightWhite: "#ffffff",
};

export function resolveXtermTheme(
  appTheme: AppThemeMode,
  keepDebianClassicBg: boolean
): ITheme {
  if (keepDebianClassicBg) {
    return DEBIAN_CLASSIC_XTERM_THEME;
  }
  return appTheme === "dark" ? DARK_SYNC_XTERM_THEME : LIGHT_SYNC_XTERM_THEME;
}
