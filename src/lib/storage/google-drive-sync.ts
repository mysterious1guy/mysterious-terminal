/**
 * SIMPLE VM — Synchronisation automatique Google Drive (compte personnel de l'utilisateur)
 *
 * - Flux OAuth 2.0 Authorization Code + PKCE (compatible COOP: same-origin + COEP: require-corp
 *   grâce au relais same-origin BroadcastChannel + localStorage, sans script tiers GSI).
 * - Scope minimal non-sensible `drive.file` : SIMPLE VM crée un dossier visible `SIMPLE VM`
 *   dans le Drive de l'étudiant et n'a accès qu'aux fichiers qu'il a lui-même créés.
 * - Renouvellement silencieux des jetons via Cloudflare Worker (zéro déconnexion après 1h).
 * - Tolérance totale aux pannes : mode hors-ligne silencieux, auto-retry sur 401/404, zéro doublon.
 */

import { ADMIN_API_URL, GOOGLE_DRIVE_CLIENT_ID } from "@/lib/config";

const DRIVE_STATE_KEY = "mt_gdrive_state_v1";
const PKCE_PENDING_KEY = "mt_gdrive_pkce_pending_v1";
const AUTH_RESULT_KEY = "mt_gdrive_auth_result_v1";
export const GDRIVE_AUTH_CHANNEL = "simple-vm-gdrive-auth";

const DRIVE_FOLDER_NAME = "SIMPLE VM";
const DRIVE_SCOPES =
  "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email";

export interface GoogleDriveConnectionState {
  email: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  folderId: string | null;
  lastSyncedAt: string | null;
  needsReconnect: boolean;
}

export interface PendingPkcePayload {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  returnPath: string;
  createdAt: number;
}

export interface AuthCallbackBroadcast {
  ok: boolean;
  state: string;
  error?: string;
  connection?: GoogleDriveConnectionState;
}

let pendingRefreshPromise: Promise<string | null> | null = null;

export function isGoogleDriveConfigured(): boolean {
  return Boolean(GOOGLE_DRIVE_CLIENT_ID && ADMIN_API_URL);
}

export function getGoogleDriveRedirectUri(): string {
  if (typeof window === "undefined") {
    return "https://simple-vm.vercel.app/auth/google-drive/callback";
  }
  return `${window.location.origin}/auth/google-drive/callback`;
}

export function loadGoogleDriveState(): GoogleDriveConnectionState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DRIVE_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GoogleDriveConnectionState>;
    if (!parsed || (!parsed.accessToken && !parsed.refreshToken)) return null;
    return {
      email: parsed.email || "",
      accessToken: parsed.accessToken || "",
      refreshToken: parsed.refreshToken || "",
      expiresAt: Number(parsed.expiresAt) || 0,
      folderId: parsed.folderId || null,
      lastSyncedAt: parsed.lastSyncedAt || null,
      needsReconnect: Boolean(parsed.needsReconnect),
    };
  } catch {
    return null;
  }
}

export function saveGoogleDriveState(
  state: GoogleDriveConnectionState | null
): void {
  if (typeof window === "undefined") return;
  try {
    if (!state) {
      window.localStorage.removeItem(DRIVE_STATE_KEY);
    } else {
      window.localStorage.setItem(DRIVE_STATE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage errors
  }
}

export function disconnectGoogleDrive(): void {
  saveGoogleDriveState(null);
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function generatePkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
  state: string;
}> {
  const verifierBytes = new Uint8Array(48);
  const stateBytes = new Uint8Array(24);
  crypto.getRandomValues(verifierBytes);
  crypto.getRandomValues(stateBytes);

  const codeVerifier = base64UrlEncode(verifierBytes);
  const state = base64UrlEncode(stateBytes);

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(codeVerifier)
  );
  const codeChallenge = base64UrlEncode(new Uint8Array(digest));

  return { codeVerifier, codeChallenge, state };
}

export function readPendingPkce(): PendingPkcePayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PKCE_PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingPkcePayload;
    if (!parsed || Date.now() - parsed.createdAt > 15 * 60 * 1000) {
      window.localStorage.removeItem(PKCE_PENDING_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingPkce(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PKCE_PENDING_KEY);
  } catch {
    // Ignore
  }
}

export function publishAuthCallbackResult(result: AuthCallbackBroadcast): void {
  if (typeof window === "undefined") return;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel(GDRIVE_AUTH_CHANNEL);
      ch.postMessage(result);
      ch.close();
    }
  } catch {
    // Ignore BroadcastChannel errors
  }
  try {
    window.localStorage.setItem(
      AUTH_RESULT_KEY,
      JSON.stringify({ ...result, ts: Date.now() })
    );
  } catch {
    // Ignore
  }
}

/**
 * Lance la connexion Google Drive sans jamais interrompre la VM Debian active :
 * - Sur desktop : ouvre un popup OAuth Google et reçoit le résultat via BroadcastChannel/localStorage.
 * - Sur mobile (si popup bloqué) : bascule proprement en redirection pleine page puis revient automatiquement.
 */
export async function connectGoogleDrive(
  returnPath = "/",
  signal?: AbortSignal
): Promise<{
  ok: boolean;
  cancelled?: boolean;
  redirected?: boolean;
  connection?: GoogleDriveConnectionState;
  error?: string;
}> {
  if (!isGoogleDriveConfigured()) {
    return {
      ok: false,
      error: "La synchronisation Google Drive n'est pas encore activée.",
    };
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return {
      ok: false,
      error: "Une connexion Internet est nécessaire pour connecter Google Drive.",
    };
  }

  const { codeVerifier, codeChallenge, state } = await generatePkcePair();
  const redirectUri = getGoogleDriveRedirectUri();

  const pending: PendingPkcePayload = {
    state,
    codeVerifier,
    redirectUri,
    returnPath,
    createdAt: Date.now(),
  };
  try {
    window.localStorage.setItem(PKCE_PENDING_KEY, JSON.stringify(pending));
    window.localStorage.removeItem(AUTH_RESULT_KEY);
  } catch {
    return {
      ok: false,
      error: "Le stockage local du navigateur est indisponible.",
    };
  }

  const authParams = new URLSearchParams({
    client_id: GOOGLE_DRIVE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: DRIVE_SCOPES,
    access_type: "offline",
    prompt: "select_account consent",
    include_granted_scopes: "true",
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    state,
  });

  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${authParams.toString()}`;

  const width = 520;
  const height = 660;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  const popup = window.open(
    authUrl,
    "simple-vm-google-drive-oauth",
    `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
  );

  // Repli mobile / bloqueur de popups : redirection propre pleine page
  if (!popup) {
    window.location.href = authUrl;
    return { ok: true, redirected: true };
  }

  return new Promise((resolve) => {
    let settled = false;
    let channel: BroadcastChannel | null = null;

    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("storage", onStorage);
      if (channel) {
        try {
          channel.close();
        } catch {
          // Ignore
        }
        channel = null;
      }
      window.clearInterval(pollTimer);
      window.clearTimeout(timeoutTimer);
    };

    const finish = (res: {
      ok: boolean;
      cancelled?: boolean;
      connection?: GoogleDriveConnectionState;
      error?: string;
    }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };

    const handlePayload = (payload: AuthCallbackBroadcast | null) => {
      if (!payload || payload.state !== state) return;
      if (payload.ok && payload.connection) {
        saveGoogleDriveState(payload.connection);
        finish({ ok: true, connection: payload.connection });
      } else {
        finish({
          ok: false,
          error: payload.error || "Connexion Google Drive annulée ou refusée.",
        });
      }
    };

    const onAbort = () => {
      finish({ ok: false, cancelled: true });
    };

    const onWindowFocus = () => {
      // Vérifie immédiatement localStorage au retour du focus sur la fenêtre principale
      try {
        const raw = window.localStorage.getItem(AUTH_RESULT_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as AuthCallbackBroadcast;
          if (parsed.state === state) {
            handlePayload(parsed);
          }
        }
      } catch {
        // Ignore
      }
    };

    const onStorage = (evt: StorageEvent) => {
      if (evt.key !== AUTH_RESULT_KEY || !evt.newValue) return;
      try {
        handlePayload(JSON.parse(evt.newValue) as AuthCallbackBroadcast);
      } catch {
        // Ignore
      }
    };

    try {
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(GDRIVE_AUTH_CHANNEL);
        channel.onmessage = (evt) => {
          handlePayload(evt.data as AuthCallbackBroadcast);
        };
      }
    } catch {
      // Fallback localStorage storage event ci-dessous
    }

    // IMPORTANT : Sous COOP: same-origin (`window.crossOriginIsolated === true`),
    // le navigateur coupe le lien avec tout popup cross-origin (accounts.google.com)
    // et renvoie `popup.closed === true` immédiatement alors que le popup est toujours ouvert !
    // On ne se fie donc à `popup.closed` QUE si la page n'est pas crossOriginIsolated.
    const canTrustPopupClosed = !window.crossOriginIsolated;
    let closedTicks = 0;
    const pollTimer = window.setInterval(() => {
      try {
        const raw = window.localStorage.getItem(AUTH_RESULT_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as AuthCallbackBroadcast;
          if (parsed.state === state) {
            handlePayload(parsed);
            return;
          }
        }
      } catch {
        // Ignore
      }

      if (canTrustPopupClosed && popup.closed) {
        closedTicks += 1;
        if (closedTicks >= 4) {
          finish({ ok: false, cancelled: true });
        }
      }
    }, 400);

    const timeoutTimer = window.setTimeout(() => {
      finish({
        ok: false,
        error: "Délai d'attente dépassé lors de la connexion Google Drive.",
      });
    }, 5 * 60 * 1000);

    if (signal?.aborted) {
      finish({ ok: false, cancelled: true });
      return;
    }
    signal?.addEventListener("abort", onAbort);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("storage", onStorage);
  });
}

/**
 * Permet à n'importe quel composant (Accueil, Terminal, Paramètres) de recevoir
 * en direct toute mise à jour de connexion / changement de compte Google Drive
 * issue du popup OAuth, même après un changement de focus ou sous COOP: same-origin.
 */
export function subscribeGoogleDriveAuthUpdates(
  onUpdate: (conn: GoogleDriveConnectionState | null) => void
): () => void {
  if (typeof window === "undefined") return () => undefined;

  let ch: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      ch = new BroadcastChannel(GDRIVE_AUTH_CHANNEL);
      ch.onmessage = (evt) => {
        const payload = evt.data as AuthCallbackBroadcast | null;
        if (payload?.ok && payload.connection) {
          saveGoogleDriveState(payload.connection);
          onUpdate(payload.connection);
        }
      };
    }
  } catch {
    // Ignore
  }

  const onStorage = (evt: StorageEvent) => {
    if (evt.key === DRIVE_STATE_KEY || evt.key === AUTH_RESULT_KEY) {
      onUpdate(loadGoogleDriveState());
    }
  };
  const onFocus = () => {
    onUpdate(loadGoogleDriveState());
  };

  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", onFocus);

  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", onFocus);
    if (ch) {
      try {
        ch.close();
      } catch {
        // Ignore
      }
    }
  };
}

/**
 * Échange un code OAuth + codeVerifier contre des jetons via le Worker Cloudflare.
 */
export async function exchangeGoogleDriveCode(params: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<{ ok: boolean; connection?: GoogleDriveConnectionState; error?: string }> {
  try {
    const res = await fetch(`${ADMIN_API_URL}/api/gdrive/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      accessToken?: string;
      refreshToken?: string;
      expiresIn?: number;
      email?: string;
      error?: string;
    };
    if (!res.ok || !json.ok || !json.accessToken) {
      return {
        ok: false,
        error: json.error || "Échec de l'authentification Google Drive.",
      };
    }

    const existing = loadGoogleDriveState();
    const nextEmail = json.email || existing?.email || "";
    const switchedAccount = Boolean(
      existing?.email && nextEmail && existing.email !== nextEmail
    );
    const connection: GoogleDriveConnectionState = {
      email: nextEmail,
      accessToken: json.accessToken,
      refreshToken:
        json.refreshToken || (switchedAccount ? "" : existing?.refreshToken || ""),
      expiresAt: Date.now() + (json.expiresIn || 3500) * 1000,
      folderId: switchedAccount ? null : existing?.folderId || null,
      lastSyncedAt: switchedAccount ? null : existing?.lastSyncedAt || null,
      needsReconnect: false,
    };
    saveGoogleDriveState(connection);
    return { ok: true, connection };
  } catch {
    return {
      ok: false,
      error: "Impossible de joindre le service d'authentification Google Drive.",
    };
  }
}

/**
 * Retourne un access_token valide, avec renouvellement silencieux automatique.
 */
export async function getValidDriveAccessToken(
  forceRefresh = false
): Promise<string | null> {
  const current = loadGoogleDriveState();
  if (!current || current.needsReconnect) return null;

  if (
    !forceRefresh &&
    current.accessToken &&
    current.expiresAt > Date.now() + 90_000
  ) {
    return current.accessToken;
  }

  if (!current.refreshToken) {
    saveGoogleDriveState({ ...current, needsReconnect: true });
    return null;
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return null;
  }

  if (pendingRefreshPromise) {
    return pendingRefreshPromise;
  }

  pendingRefreshPromise = (async () => {
    try {
      const res = await fetch(`${ADMIN_API_URL}/api/gdrive/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        accessToken?: string;
        expiresIn?: number;
        revoked?: boolean;
      };
      if (!res.ok || !json.ok || !json.accessToken) {
        if (json.revoked || res.status === 401) {
          saveGoogleDriveState({ ...current, needsReconnect: true });
        }
        return null;
      }

      const updated: GoogleDriveConnectionState = {
        ...current,
        accessToken: json.accessToken,
        expiresAt: Date.now() + (json.expiresIn || 3500) * 1000,
        needsReconnect: false,
      };
      saveGoogleDriveState(updated);
      return updated.accessToken;
    } catch {
      return null;
    } finally {
      pendingRefreshPromise = null;
    }
  })();

  return pendingRefreshPromise;
}

async function driveFetch(
  url: string,
  init: RequestInit = {},
  allowRetry = true
): Promise<Response | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  const token = await getValidDriveAccessToken(false);
  if (!token) return null;

  const fetchWithTimeout = async (authToken: string): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${authToken}`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      return await fetch(url, {
        ...init,
        headers,
        mode: "cors",
        credentials: "omit",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const res = await fetchWithTimeout(token);
    if (res.status === 401 && allowRetry) {
      const refreshed = await getValidDriveAccessToken(true);
      if (!refreshed) return null;
      return await fetchWithTimeout(refreshed);
    }
    return res;
  } catch {
    return null;
  }
}

function getBackupFileName(username: string): string {
  const safe = username.trim().replace(/[^a-zA-Z0-9_-]/g, "_") || "etudiant";
  return `simple-vm-home-${safe}.tar.gz`;
}

async function ensureSimpleVmFolderId(forceRecreate = false): Promise<string | null> {
  const current = loadGoogleDriveState();
  if (!current) return null;

  if (current.folderId && !forceRecreate) {
    return current.folderId;
  }

  // 1. Cherche un dossier "SIMPLE VM" existant créé par cette application
  const q = encodeURIComponent(
    `name = '${DRIVE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const listRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=5`
  );
  if (listRes && listRes.ok) {
    const listJson = (await listRes.json().catch(() => ({}))) as {
      files?: Array<{ id: string; name: string }>;
    };
    const found = listJson.files?.[0];
    if (found?.id) {
      saveGoogleDriveState({ ...current, folderId: found.id });
      return found.id;
    }
  }

  // 2. Sinon crée le dossier "SIMPLE VM"
  const createRes = await driveFetch("https://www.googleapis.com/drive/v3/files", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: DRIVE_FOLDER_NAME,
      mimeType: "application/vnd.google-apps.folder",
    }),
  });
  if (!createRes || !createRes.ok) return null;
  const created = (await createRes.json().catch(() => ({}))) as { id?: string };
  if (!created.id) return null;

  const latest = loadGoogleDriveState();
  if (latest) {
    saveGoogleDriveState({ ...latest, folderId: created.id });
  }
  return created.id;
}

async function findBackupFileInFolder(
  folderId: string,
  username: string
): Promise<{ id: string; name: string; modifiedTime?: string } | null> {
  const exactName = getBackupFileName(username);
  const qExact = encodeURIComponent(
    `'${folderId}' in parents and name = '${exactName}' and trashed = false`
  );
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${qExact}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=1`
  );
  if (res && res.ok) {
    const json = (await res.json().catch(() => ({}))) as {
      files?: Array<{ id: string; name: string; modifiedTime?: string }>;
    };
    if (json.files?.[0]) return json.files[0];
  }

  // Repli : dernière sauvegarde simple-vm-home-*.tar.gz présente dans SIMPLE VM (pratique lors d'un changement d'appareil)
  const qAny = encodeURIComponent(
    `'${folderId}' in parents and name contains 'simple-vm-home-' and trashed = false`
  );
  const anyRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${qAny}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=1`
  );
  if (anyRes && anyRes.ok) {
    const json = (await anyRes.json().catch(() => ({}))) as {
      files?: Array<{ id: string; name: string; modifiedTime?: string }>;
    };
    if (json.files?.[0]) return json.files[0];
  }

  return null;
}

export type DriveSyncErrorCode =
  | "DRIVE_FULL"
  | "AUTH_EXPIRED"
  | "OFFLINE"
  | "RATE_LIMITED"
  | "TOO_LARGE"
  | "NETWORK"
  | "API_ERROR";

export interface DriveQuotaInfo {
  limitBytes: number;
  usageBytes: number;
  availableBytes: number | null;
  percentUsed: number | null;
}

export interface DriveUploadResult {
  ok: boolean;
  syncedAt?: string;
  errorCode?: DriveSyncErrorCode;
  errorMessage?: string;
}

/**
 * Récupère le quota réel (utilisé / total) du Google Drive connecté
 * (compatible 15 Go, 100 Go, 2 To et comptes Google Workspace sans plafond fixe).
 */
export async function getGoogleDriveQuota(): Promise<DriveQuotaInfo | null> {
  try {
    const res = await driveFetch(
      "https://www.googleapis.com/drive/v3/about?fields=storageQuota"
    );
    if (!res || !res.ok) return null;
    const json = (await res.json().catch(() => ({}))) as {
      storageQuota?: {
        limit?: string;
        usage?: string;
      };
    };
    const limitBytes = Number.parseInt(json.storageQuota?.limit || "0", 10) || 0;
    const usageBytes = Number.parseInt(json.storageQuota?.usage || "0", 10) || 0;
    if (limitBytes <= 0) {
      return {
        limitBytes: 0,
        usageBytes,
        availableBytes: null,
        percentUsed: null,
      };
    }
    const availableBytes = Math.max(0, limitBytes - usageBytes);
    const percentUsed = Math.min(100, Math.round((usageBytes / limitBytes) * 100));
    return { limitBytes, usageBytes, availableBytes, percentUsed };
  } catch {
    return null;
  }
}

async function classifyDriveFailure(
  res: Response | null
): Promise<{ errorCode: DriveSyncErrorCode; errorMessage: string }> {
  if (!res) {
    const current = loadGoogleDriveState();
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return {
        errorCode: "OFFLINE",
        errorMessage:
          "Hors ligne : vos fichiers restent sauvegardés localement et seront envoyés sur Google Drive dès le retour d'Internet.",
      };
    }
    if (current?.needsReconnect) {
      return {
        errorCode: "AUTH_EXPIRED",
        errorMessage:
          "Votre session Google Drive a expiré. Reconnectez votre compte dans Paramètres (vos fichiers locaux sont intacts).",
      };
    }
    return {
      errorCode: "NETWORK",
      errorMessage:
        "Google Drive temporairement injoignable. Vos fichiers restent sauvegardés localement.",
    };
  }

  let reason = "";
  let apiMsg = "";
  try {
    const body = (await res.clone().json()) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    reason = body.error?.errors?.[0]?.reason || "";
    apiMsg = body.error?.message || body.error?.errors?.[0]?.message || "";
  } catch {
    // Ignore non-JSON error body
  }

  const combined = `${reason} ${apiMsg}`.toLowerCase();
  if (
    res.status === 507 ||
    combined.includes("storagequotaexceeded") ||
    combined.includes("quotaexceeded") ||
    combined.includes("storage quota") ||
    combined.includes("insufficient storage")
  ) {
    return {
      errorCode: "DRIVE_FULL",
      errorMessage:
        "Votre Google Drive est plein (espace de stockage dépassé). Vos fichiers restent sauvegardés dans le navigateur : libérez de l'espace sur Google Drive ou basculez vers le dossier PC / navigateur.",
    };
  }

  if (res.status === 413) {
    return {
      errorCode: "TOO_LARGE",
      errorMessage:
        "L'archive /home est trop volumineuse pour l'envoi direct sur Google Drive. Supprimez les gros fichiers temporaires ou utilisez un dossier PC.",
    };
  }

  if (
    res.status === 429 ||
    combined.includes("ratelimitexceeded") ||
    combined.includes("userratelimitexceeded")
  ) {
    return {
      errorCode: "RATE_LIMITED",
      errorMessage:
        "Google Drive demande une courte pause (limite de requêtes). Sauvegarde locale effectuée, nouvel essai automatique dans 60 s.",
    };
  }

  if (
    res.status === 401 ||
    combined.includes("insufficientpermissions") ||
    combined.includes("insufficientfilepermissions")
  ) {
    const current = loadGoogleDriveState();
    if (current) {
      saveGoogleDriveState({ ...current, needsReconnect: true });
    }
    return {
      errorCode: "AUTH_EXPIRED",
      errorMessage:
        "Autorisation Google Drive expirée ou révoquée. Cliquez sur Reconnecter Google Drive dans Paramètres.",
    };
  }

  return {
    errorCode: "API_ERROR",
    errorMessage:
      apiMsg || `Erreur Google Drive (HTTP ${res.status}). Sauvegarde locale conservée.`,
  };
}

/**
 * Enregistre ou met à jour `SIMPLE VM/simple-vm-home-<user>.tar.gz` sur le Drive de l'utilisateur
 * sans créer de doublons, avec détection explicite des quotas pleins (storageQuotaExceeded),
 * perte de réseau et expiration de session.
 */
export async function uploadHomeArchiveToDrive(
  username: string,
  archiveBuffer: ArrayBuffer
): Promise<DriveUploadResult> {
  try {
    if (!archiveBuffer || archiveBuffer.byteLength === 0) {
      return { ok: false, errorCode: "API_ERROR", errorMessage: "Archive vide." };
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return {
        ok: false,
        errorCode: "OFFLINE",
        errorMessage:
          "Hors ligne : sauvegarde locale effectuée, envoi Google Drive automatique dès le retour d'Internet.",
      };
    }

    let folderId = await ensureSimpleVmFolderId(false);
    if (!folderId) {
      const current = loadGoogleDriveState();
      if (current?.needsReconnect) {
        return {
          ok: false,
          errorCode: "AUTH_EXPIRED",
          errorMessage:
            "Session Google Drive expirée. Reconnectez votre compte dans Paramètres.",
        };
      }
      return {
        ok: false,
        errorCode: "NETWORK",
        errorMessage:
          "Impossible d'accéder au dossier SIMPLE VM sur Google Drive (vérifiez votre connexion ou votre quota).",
      };
    }

    const fileName = getBackupFileName(username);
    const existing = await findBackupFileInFolder(folderId, username);

    let uploadRes: Response | null = null;
    if (existing && existing.name === fileName) {
      // Mise à jour in-place (0 doublon)
      uploadRes = await driveFetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existing.id)}?uploadType=media`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/gzip" },
          body: archiveBuffer,
        }
      );
    }

    if (!uploadRes || uploadRes.status === 404) {
      if (uploadRes?.status === 404) {
        folderId = await ensureSimpleVmFolderId(true);
        if (!folderId) {
          return {
            ok: false,
            errorCode: "API_ERROR",
            errorMessage: "Impossible de recréer le dossier SIMPLE VM sur Google Drive.",
          };
        }
      }

      // Création multipart (métadonnées JSON + binaire gzip en une seule requête)
      const boundary = `simplevm_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const metadataPart = JSON.stringify({
        name: fileName,
        parents: [folderId],
        mimeType: "application/gzip",
        description: "Sauvegarde automatique SIMPLE VM (/home + historique Bash)",
      });

      const enc = new TextEncoder();
      const head = enc.encode(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataPart}\r\n--${boundary}\r\nContent-Type: application/gzip\r\n\r\n`
      );
      const tail = enc.encode(`\r\n--${boundary}--`);
      const bodyBytes = new Uint8Array(
        head.byteLength + archiveBuffer.byteLength + tail.byteLength
      );
      bodyBytes.set(head, 0);
      bodyBytes.set(new Uint8Array(archiveBuffer), head.byteLength);
      bodyBytes.set(tail, head.byteLength + archiveBuffer.byteLength);

      uploadRes = await driveFetch(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
        {
          method: "POST",
          headers: {
            "Content-Type": `multipart/related; boundary=${boundary}`,
          },
          body: bodyBytes,
        }
      );
    }

    if (!uploadRes || !uploadRes.ok) {
      const classified = await classifyDriveFailure(uploadRes);
      return { ok: false, ...classified };
    }

    const syncedAt = new Date().toISOString();
    const latest = loadGoogleDriveState();
    if (latest) {
      saveGoogleDriveState({ ...latest, lastSyncedAt: syncedAt });
    }
    return { ok: true, syncedAt };
  } catch {
    return {
      ok: false,
      errorCode: "NETWORK",
      errorMessage:
        "Erreur réseau pendant la synchronisation Google Drive (sauvegarde locale conservée).",
    };
  }
}

/**
 * Télécharge la sauvegarde `/home` depuis le Google Drive de l'utilisateur
 * (pour restaurer automatiquement ses fichiers sur un nouvel appareil ou après réinstallation).
 */
export async function downloadHomeArchiveFromDrive(
  username: string
): Promise<{
  buffer: ArrayBuffer;
  fileName: string;
  modifiedTime?: string;
} | null> {
  try {
    if (typeof navigator !== "undefined" && !navigator.onLine) return null;
    const folderId = await ensureSimpleVmFolderId(false);
    if (!folderId) return null;

    const file = await findBackupFileInFolder(folderId, username);
    if (!file) return null;

    const dlRes = await driveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`
    );
    if (!dlRes || !dlRes.ok) return null;

    const buffer = await dlRes.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    // Vérifie l'en-tête gzip (0x1f 0x8b) pour ne jamais injecter un fichier corrompu
    if (bytes.byteLength < 20 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
      return null;
    }

    return {
      buffer,
      fileName: file.name,
      modifiedTime: file.modifiedTime,
    };
  } catch {
    return null;
  }
}

/**
 * Supprime proprement TOUTES les sauvegardes SIMPLE VM de l'utilisateur dans son
 * dossier Drive `SIMPLE VM` (ainsi que le dossier `SIMPLE VM` lui-même s'il devient vide)
 * pour ne laisser aucun résidu sur Google Drive.
 */
export async function deleteHomeArchiveFromDrive(
  username: string
): Promise<boolean> {
  try {
    const folderId = await ensureSimpleVmFolderId(false);
    if (!folderId) return false;

    const exactName = getBackupFileName(username);
    const q = encodeURIComponent(
      `'${folderId}' in parents and trashed = false`
    );
    const listRes = await driveFetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=50`
    );
    let remainingOthers = 0;
    let deletedAny = false;

    if (listRes && listRes.ok) {
      const listJson = (await listRes.json().catch(() => ({}))) as {
        files?: Array<{ id: string; name: string }>;
      };
      for (const file of listJson.files || []) {
        if (
          file.name === exactName ||
          file.name.startsWith("simple-vm-home-")
        ) {
          const delRes = await driveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}`,
            { method: "DELETE" }
          );
          if (delRes && (delRes.ok || delRes.status === 204 || delRes.status === 404)) {
            deletedAny = true;
          }
        } else {
          remainingOthers += 1;
        }
      }
    }

    // Si le dossier SIMPLE VM est désormais vide, le supprime également proprement
    if (remainingOthers === 0) {
      await driveFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}`,
        { method: "DELETE" }
      ).catch(() => undefined);
      const latest = loadGoogleDriveState();
      if (latest) {
        saveGoogleDriveState({
          ...latest,
          folderId: null,
          lastSyncedAt: null,
        });
      }
    } else {
      const latest = loadGoogleDriveState();
      if (latest) {
        saveGoogleDriveState({ ...latest, lastSyncedAt: null });
      }
    }

    return deletedAny || remainingOthers === 0;
  } catch {
    return false;
  }
}
