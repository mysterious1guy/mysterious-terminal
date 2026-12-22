"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { AppThemeMode } from "@/types/vm";
import {
  loadUserPreferences,
  saveUserPreferences,
} from "@/lib/vm/session-intent";

export const THEME_STORAGE_KEY = "mt_theme_mode";

interface ThemeContextValue {
  theme: AppThemeMode;
  setTheme: (next: AppThemeMode) => void;
  toggleTheme: () => void;
  keepDebianClassicBg: boolean;
  setKeepDebianClassicBg: (keep: boolean) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<AppThemeMode>("dark");
  const [keepDebianClassicBg, setKeepDebianClassicBgState] = useState(true);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    const initialTheme: AppThemeMode =
      savedTheme === "light" || savedTheme === "dark"
        ? savedTheme
        : window.matchMedia("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark";

    setThemeState(initialTheme);
    document.documentElement.dataset.theme = initialTheme;

    const prefs = loadUserPreferences();
    setKeepDebianClassicBgState(prefs.keepDebianTerminalBg);
  }, []);

  const setTheme = useCallback((next: AppThemeMode) => {
    setThemeState(next);
    document.documentElement.dataset.theme = next;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore private mode errors
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: AppThemeMode = prev === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore private mode errors
      }
      return next;
    });
  }, []);

  const setKeepDebianClassicBg = useCallback((keep: boolean) => {
    setKeepDebianClassicBgState(keep);
    saveUserPreferences({ keepDebianTerminalBg: keep });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      setTheme,
      toggleTheme,
      keepDebianClassicBg,
      setKeepDebianClassicBg,
    }),
    [theme, setTheme, toggleTheme, keepDebianClassicBg, setKeepDebianClassicBg]
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme doit être utilisé dans <ThemeProvider>.");
  }
  return ctx;
}
