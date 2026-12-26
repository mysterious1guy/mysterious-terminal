import type {
  NetworkRelayType,
  StoragePreferenceMode,
  UserCredentials,
  VMLaunchIntent,
} from "@/types/vm";
import { DEFAULT_CREDENTIALS } from "@/lib/config";

const LAUNCH_INTENT_KEY = "mt_launch_intent_v1";
const PREFS_KEY = "mt_user_prefs_v1";
export const STORAGE_CHOICE_KEY = "mt_storage_choice_v2";

export function loadStoredStorageChoice(): StoragePreferenceMode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_CHOICE_KEY);
    if (raw === "pc-folder" || raw === "google-drive") return raw;
    if (raw === "browser-2gb" || raw === "browser") return "browser";
    return null;
  } catch {
    return null;
  }
}

export function saveStoredStorageChoice(mode: StoragePreferenceMode): void {
  if (typeof window === "undefined") return;
  try {
    const val = mode === "browser" ? "browser-2gb" : mode;
    window.localStorage.setItem(STORAGE_CHOICE_KEY, val);
  } catch {
    // Ignore storage errors
  }
}

export function clearStoredStorageChoice(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_CHOICE_KEY);
    window.sessionStorage.removeItem(LAUNCH_INTENT_KEY);
  } catch {
    // Ignore storage errors
  }
}

export interface StoredUserPreferences {
  sessionName: string;
  username: string;
  hostname: string;
  customRelayUrl: string;
  customRelayType: NetworkRelayType;
  customImageUrl: string;
  customStateUrl: string;
  keepDebianTerminalBg: boolean;
}

const RESERVED_LINUX_USERS = new Set([
  "root",
  "daemon",
  "bin",
  "sys",
  "sync",
  "games",
  "man",
  "lp",
  "mail",
  "news",
  "uucp",
  "proxy",
  "www-data",
  "backup",
  "list",
  "irc",
  "nobody",
  "systemd-network",
  "systemd-resolve",
  "messagebus",
  "sshd",
  "_apt",
]);

export function validateLinuxUsername(username: string): string | null {
  const trimmed = username.trim();
  if (!trimmed) {
    return "Le nom d'utilisateur est obligatoire.";
  }
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(trimmed)) {
    return "Utilisez uniquement des lettres minuscules, chiffres, '_' ou '-' (commençant par une lettre ou '_').";
  }
  if (RESERVED_LINUX_USERS.has(trimmed)) {
    return `Le nom d'utilisateur "${trimmed}" est réservé par Debian.`;
  }
  return null;
}

export function validateLinuxHostname(hostname: string): string | null {
  const trimmed = hostname.trim();
  if (!trimmed) {
    return "Le nom de machine (hostname) est obligatoire.";
  }
  if (trimmed.length > 63) {
    return "Le hostname ne doit pas dépasser 63 caractères.";
  }
  if (!/^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(trimmed)) {
    return "Utilisez uniquement lettres, chiffres et tirets '-' (sans tiret au début ni à la fin).";
  }
  return null;
}

export function validatePassword(
  password: string,
  label: string
): string | null {
  if (!password || password.length < 1) {
    return `Le ${label} est obligatoire.`;
  }
  if (password.includes("\n") || password.includes("\r") || password.includes("\0")) {
    return `Le ${label} contient un caractère de contrôle non autorisé.`;
  }
  return null;
}

export function normalizeV86RelayUrl(
  rawUrl: string,
  relayType: NetworkRelayType
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";

  if (relayType === "fetch") {
    return "fetch";
  }

  if (relayType === "wisp") {
    if (trimmed.startsWith("wisp://") || trimmed.startsWith("wisps://")) {
      return trimmed;
    }
    if (trimmed.startsWith("wss://")) {
      return `wisps://${trimmed.slice("wss://".length)}`;
    }
    if (trimmed.startsWith("ws://")) {
      return `wisp://${trimmed.slice("ws://".length)}`;
    }
    if (trimmed.startsWith("https://")) {
      return `wisps://${trimmed.slice("https://".length)}`;
    }
    if (trimmed.startsWith("http://")) {
      return `wisp://${trimmed.slice("http://".length)}`;
    }
    return `wisps://${trimmed}`;
  }

  // Legacy WebSocket Ethernet relay (websockproxy)
  if (trimmed.startsWith("ws://") || trimmed.startsWith("wss://")) {
    return trimmed;
  }
  if (trimmed.startsWith("wisps://")) {
    return `wss://${trimmed.slice("wisps://".length)}`;
  }
  if (trimmed.startsWith("wisp://")) {
    return `ws://${trimmed.slice("wisp://".length)}`;
  }
  if (trimmed.startsWith("https://")) {
    return `wss://${trimmed.slice("https://".length)}`;
  }
  if (trimmed.startsWith("http://")) {
    return `ws://${trimmed.slice("http://".length)}`;
  }
  return `wss://${trimmed}`;
}

/**
 * Stocke l'intention de lancement en sessionStorage uniquement (jamais dans l'URL)
 * afin d'éviter toute exposition des mots de passe dans l'historique navigateur.
 */
export function saveLaunchIntent(intent: VMLaunchIntent): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(LAUNCH_INTENT_KEY, JSON.stringify(intent));
    saveUserPreferences({
      ...(intent.sessionName !== undefined
        ? { sessionName: intent.sessionName.trim().slice(0, 48) }
        : {}),
      username: intent.credentials.username,
      hostname: intent.credentials.hostname,
      ...(intent.customRelayUrl !== undefined
        ? { customRelayUrl: intent.customRelayUrl }
        : {}),
      ...(intent.customRelayType !== undefined
        ? { customRelayType: intent.customRelayType }
        : {}),
      ...(intent.customImageUrl !== undefined
        ? { customImageUrl: intent.customImageUrl }
        : {}),
      ...(intent.customStateUrl !== undefined
        ? { customStateUrl: intent.customStateUrl }
        : {}),
    });
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function loadLaunchIntent(): VMLaunchIntent {
  const prefs = loadUserPreferences();
  const fallbackCredentials: UserCredentials = {
    username: prefs.username || DEFAULT_CREDENTIALS.username,
    hostname: prefs.hostname || DEFAULT_CREDENTIALS.hostname,
    userPassword: "debian",
    rootPassword: "root",
  };

  if (typeof window === "undefined") {
    return {
      credentials: fallbackCredentials,
      resumeSavedSession: true,
    };
  }

  try {
    const raw = window.sessionStorage.getItem(LAUNCH_INTENT_KEY);
    if (!raw) {
      return {
        sessionName: prefs.sessionName || "Ma session Debian",
        credentials: fallbackCredentials,
        resumeSavedSession: true,
        storageMode: loadStoredStorageChoice() ?? undefined,
        customRelayUrl: prefs.customRelayUrl || undefined,
        customRelayType: prefs.customRelayType,
        customImageUrl: prefs.customImageUrl || undefined,
        customStateUrl: prefs.customStateUrl || undefined,
      };
    }
    const parsed = JSON.parse(raw) as Partial<VMLaunchIntent>;
    return {
      sessionName:
        parsed.sessionName?.trim() || prefs.sessionName || "Ma session Debian",
      credentials: {
        username:
          parsed.credentials?.username?.trim() || fallbackCredentials.username,
        hostname:
          parsed.credentials?.hostname?.trim() || fallbackCredentials.hostname,
        userPassword:
          parsed.credentials?.userPassword || fallbackCredentials.userPassword,
        rootPassword:
          parsed.credentials?.rootPassword || fallbackCredentials.rootPassword,
      },
      resumeSavedSession: Boolean(parsed.resumeSavedSession),
      storageMode: parsed.storageMode ?? loadStoredStorageChoice() ?? undefined,
      customImageUrl: parsed.customImageUrl ?? (prefs.customImageUrl || undefined),
      customStateUrl: parsed.customStateUrl ?? (prefs.customStateUrl || undefined),
      customRelayUrl: parsed.customRelayUrl ?? (prefs.customRelayUrl || undefined),
      customRelayType: parsed.customRelayType ?? prefs.customRelayType,
    };
  } catch {
    return {
      credentials: fallbackCredentials,
      resumeSavedSession: true,
    };
  }
}

export function loadUserPreferences(): StoredUserPreferences {
  const defaults: StoredUserPreferences = {
    sessionName: "",
    username: DEFAULT_CREDENTIALS.username,
    hostname: DEFAULT_CREDENTIALS.hostname,
    customRelayUrl: "",
    customRelayType: "wisp",
    customImageUrl: "",
    customStateUrl: "",
    keepDebianTerminalBg: true,
  };

  if (typeof window === "undefined") return defaults;

  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<StoredUserPreferences>;
    return {
      ...defaults,
      ...parsed,
    };
  } catch {
    return defaults;
  }
}

export function saveUserPreferences(
  patch: Partial<StoredUserPreferences>
): StoredUserPreferences {
  const next = { ...loadUserPreferences(), ...patch };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage failures
    }
  }
  return next;
}
