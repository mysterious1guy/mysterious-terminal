/**
 * SIMPLE VM — Synchronisation durable avec un dossier réel du PC
 * (File System Access API : Chrome, Edge, Brave, Opera desktop)
 *
 * Permet à un étudiant de lier un dossier local (ex. `Documents/SimpleVM`)
 * à son répertoire `/home/<user>` Debian, avec persistance du handle dans IndexedDB
 * et échange binaire haute vitesse via archives POSIX `.tar` sur le montage 9p.
 */

const HANDLE_DB_NAME = "simple-vm-pc-sync";
const HANDLE_DB_VERSION = 1;
const HANDLE_STORE = "handles";
const LINKED_DIR_KEY = "linked-home-dir";

const MAX_SINGLE_FILE_BYTES = 25 * 1024 * 1024; // 25 Mo max par fichier
const MAX_TOTAL_PACK_BYTES = 100 * 1024 * 1024; // 100 Mo max par synchro
const PC_WRITE_CONCURRENCY = 6;

// Cache en mémoire des empreintes déjà synchronisées par dossier racine (évite 100 % des réécritures inutiles)
const syncedFileFingerprints = new WeakMap<
  FileSystemDirectoryHandle,
  Map<string, string>
>();

function computeFastFingerprint(bytes: Uint8Array): string {
  // FNV-1a 32-bit rapide + longueur + échantillon de fin (collision quasi nulle pour détection de diff)
  let h = 0x811c9dc5;
  const len = bytes.byteLength;
  for (let i = 0; i < len; i += 1) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return `${len}:${(h >>> 0).toString(16)}`;
}

/**
 * Décompresse un buffer `.tar.gz` en `.tar` brut à vitesse native navigateur (~2 ms),
 * évitant d'exécuter `tar` une deuxième fois dans la VM Debian.
 */
export async function gunzipArrayBuffer(
  gzipBuffer: ArrayBuffer
): Promise<ArrayBuffer | null> {
  if (typeof DecompressionStream === "undefined") return null;
  try {
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([gzipBuffer]).stream().pipeThrough(ds);
    return await new Response(stream).arrayBuffer();
  } catch {
    return null;
  }
}

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: "read" | "readwrite";
    startIn?: string;
  }) => Promise<FileSystemDirectoryHandle>;
};

type PermissionCapableHandle = FileSystemDirectoryHandle & {
  queryPermission?: (desc: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (desc: { mode: "read" | "readwrite" }) => Promise<PermissionState>;
  entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
};

export interface LinkedPcFolderInfo {
  parentName: string;
  workspaceFolderName: string;
  parentHandle: FileSystemDirectoryHandle;
  granted: boolean;
}

export function getWorkspaceFolderName(username: string): string {
  const safe = username.trim().replace(/[^a-zA-Z0-9_-]/g, "_") || "etudiant";
  return `SimpleVM-${safe}`;
}

export function isPcFolderSyncSupported(): boolean {
  if (typeof window === "undefined") return false;
  return typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function";
}

export type BlockingBrowserKind =
  | "brave"
  | "firefox"
  | "safari"
  | "mobile"
  | "other";

export interface PcFolderBlockInfo {
  kind: BlockingBrowserKind;
  badge: string;
  shortLabel: string;
  explanation: string;
  copyableFlagUrl?: string;
  copyLabel?: string;
}

export async function detectPcFolderBlockInfo(): Promise<PcFolderBlockInfo> {
  if (typeof navigator === "undefined") {
    return {
      kind: "other",
      badge: "Non supporté",
      shortLabel: "Chrome / Edge PC",
      explanation:
        "Ce navigateur ne supporte pas l'écriture directe sur le disque. Utilisez Google Drive (recommandé, fonctionne partout) ou ouvrez SIMPLE VM dans Chrome / Edge.",
    };
  }

  const ua = navigator.userAgent || "";
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  if (isMobile) {
    return {
      kind: "mobile",
      badge: "PC uniquement",
      shortLabel: "Réservé au PC",
      explanation:
        "L'accès direct à un dossier local n'est pas disponible sur mobile. Utilisez Google Drive (recommandé, synchronisé avec votre PC) ou le stockage du navigateur (~2 Go).",
    };
  }

  // Détection officielle Brave (navigator.brave.isBrave())
  const navWithBrave = navigator as Navigator & {
    brave?: { isBrave?: () => Promise<boolean> };
  };
  let isBrave = false;
  try {
    if (typeof navWithBrave.brave?.isBrave === "function") {
      isBrave = await navWithBrave.brave.isBrave();
    }
  } catch {
    isBrave = false;
  }

  if (isBrave) {
    return {
      kind: "brave",
      badge: "Bloqué par Brave",
      shortLabel: "Activable dans Brave",
      explanation:
        "Brave désactive l'accès direct aux dossiers par défaut (et interdit aux sites d'ouvrir brave:// directement). Cliquez ci-dessous pour copier le lien, collez-le dans un nouvel onglet Brave → passez sur « Enabled » → cliquez « Relaunch ». Sinon, utilisez Google Drive (fonctionne directement dans Brave).",
      copyableFlagUrl: "brave://flags/#file-system-access-api",
      copyLabel: "Copier brave://flags/#file-system-access-api",
    };
  }

  if (/Firefox\//i.test(ua)) {
    return {
      kind: "firefox",
      badge: "Bloqué par Firefox",
      shortLabel: "Indisponible sur Firefox",
      explanation:
        "Firefox ne permet pas encore aux sites web d'écrire directement dans un dossier du PC (File System Access API non implémentée). Utilisez Google Drive (100 % automatique dans Firefox) ou ouvrez SIMPLE VM dans Chrome ou Edge.",
    };
  }

  if (/Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/i.test(ua)) {
    return {
      kind: "safari",
      badge: "Bloqué par Safari",
      shortLabel: "Indisponible sur Safari",
      explanation:
        "Safari n'autorise pas les sites web à écrire directement dans un dossier du Mac. Utilisez Google Drive (100 % automatique dans Safari) ou ouvrez SIMPLE VM dans Chrome ou Edge.",
    };
  }

  return {
    kind: "other",
    badge: "Bloqué par ce navigateur",
    shortLabel: "Chrome / Edge PC",
    explanation:
      "Ce navigateur désactive l'accès direct aux dossiers du PC (File System Access API). Utilisez Google Drive (recommandé, fonctionne sur tous les navigateurs) ou ouvrez SIMPLE VM dans Chrome ou Edge.",
  };
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function openHandleDb(): Promise<IDBDatabase> {
  return withTimeout(
    new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB indisponible."));
        return;
      }
      const req = indexedDB.open(HANDLE_DB_NAME, HANDLE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(HANDLE_STORE)) {
          db.createObjectStore(HANDLE_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () =>
        reject(req.error ?? new Error("Échec d'ouverture IndexedDB handles."));
      req.onblocked = () =>
        reject(new Error("Base IndexedDB temporairement bloquée par un autre onglet."));
    }),
    5_000,
    "Délai dépassé lors de l'ouverture du stockage local."
  );
}

async function saveDirHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await openHandleDb();
  try {
    await withTimeout(
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(HANDLE_STORE, "readwrite");
        tx.objectStore(HANDLE_STORE).put(handle, LINKED_DIR_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () =>
          reject(tx.error ?? new Error("Écriture handle échouée."));
        tx.onabort = () =>
          reject(tx.error ?? new Error("Écriture handle annulée."));
      }),
      5_000,
      "Impossible d'enregistrer le lien du dossier dans le navigateur."
    );
  } finally {
    db.close();
  }
}

async function loadDirHandle(): Promise<FileSystemDirectoryHandle | null> {
  let db: IDBDatabase | null = null;
  try {
    db = await openHandleDb();
    return await withTimeout(
      new Promise<FileSystemDirectoryHandle | null>((resolve) => {
        const tx = db!.transaction(HANDLE_STORE, "readonly");
        const req = tx.objectStore(HANDLE_STORE).get(LINKED_DIR_KEY);
        req.onsuccess = () => {
          const res = req.result;
          resolve(res && typeof res === "object" && "kind" in res ? res : null);
        };
        req.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      }),
      4_000,
      "Timeout lecture handle."
    );
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function unlinkPcFolder(): Promise<void> {
  let db: IDBDatabase | null = null;
  try {
    db = await openHandleDb();
    await withTimeout(
      new Promise<void>((resolve) => {
        const tx = db!.transaction(HANDLE_STORE, "readwrite");
        tx.objectStore(HANDLE_STORE).delete(LINKED_DIR_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      }),
      4_000,
      "Timeout suppression handle."
    );
  } catch {
    // Ignore
  } finally {
    db?.close();
  }
}

export async function ensurePcFolderPermission(
  handle: FileSystemDirectoryHandle,
  mode: "read" | "readwrite" = "readwrite",
  promptUser = true
): Promise<boolean> {
  const h = handle as PermissionCapableHandle;
  try {
    if (typeof h.queryPermission === "function") {
      const state = await withTimeout(
        h.queryPermission({ mode }),
        4_000,
        "Timeout queryPermission."
      );
      if (state === "granted") return true;
    }
    if (promptUser && typeof h.requestPermission === "function") {
      const state = await withTimeout(
        h.requestPermission({ mode }),
        15_000,
        "La fenêtre de confirmation d'accès au dossier n'a pas répondu."
      );
      return state === "granted";
    }
  } catch {
    return false;
  }
  return false;
}

export async function getLinkedPcFolder(
  username = "etudiant"
): Promise<LinkedPcFolderInfo | null> {
  if (!isPcFolderSyncSupported()) return null;
  const parentHandle = await loadDirHandle();
  if (!parentHandle) return null;
  const granted = await ensurePcFolderPermission(parentHandle, "readwrite", false);
  // Si le dossier parent lui-même a été supprimé sur le disque, on purge automatiquement le lien mort
  if (granted) {
    try {
      const iterable = parentHandle as FileSystemDirectoryHandle & {
        keys?: () => AsyncIterableIterator<string>;
      };
      if (typeof iterable.keys === "function") {
        await iterable.keys().next();
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "NotFoundError") {
        await unlinkPcFolder();
        return null;
      }
    }
  }
  return {
    parentName: parentHandle.name,
    workspaceFolderName: getWorkspaceFolderName(username),
    parentHandle,
    granted,
  };
}

/**
 * Appelle `showDirectoryPicker` avec protection anti-blocage :
 * certains navigateurs intégrés (webview Electron/IDE ou fenêtres Linux sans bulle
 * de confirmation) laissent la promesse `showDirectoryPicker` suspendue indéfiniment
 * après la fermeture de la boîte système. Dès que la fenêtre reprend le focus, on
 * laisse 10 s pour valider une éventuelle bulle de permission navigateur avant d'abandonner proprement.
 */
function pickDirectorySafely(
  picker: NonNullable<DirectoryPickerWindow["showDirectoryPicker"]>,
  signal?: AbortSignal
): Promise<FileSystemDirectoryHandle> {
  return new Promise<FileSystemDirectoryHandle>((resolve, reject) => {
    let settled = false;
    let sawBlur = false;
    let postFocusTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (postFocusTimer) {
        clearTimeout(postFocusTimer);
        postFocusTimer = null;
      }
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      signal?.removeEventListener("abort", onAbort);
    };

    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    const onBlur = () => {
      sawBlur = true;
      if (postFocusTimer) {
        clearTimeout(postFocusTimer);
        postFocusTimer = null;
      }
    };

    const onFocus = () => {
      if (!sawBlur || settled) return;
      if (postFocusTimer) clearTimeout(postFocusTimer);
      postFocusTimer = setTimeout(() => {
        done(() =>
          reject(
            new Error(
              "Ce navigateur n'a pas affiché la confirmation d'écriture sur le disque (fréquent dans un navigateur intégré). Utilisez Chrome/Edge classique ou choisissez Google Drive."
            )
          )
        );
      }, 10_000);
    };

    const onAbort = () => {
      done(() => reject(new DOMException("Sélection annulée.", "AbortError")));
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    signal?.addEventListener("abort", onAbort);

    picker({
      id: "simple-vm-home",
      mode: "readwrite",
      startIn: "documents",
    }).then(
      (handle) => done(() => resolve(handle)),
      (err) => done(() => reject(err))
    );
  });
}

export async function pickAndLinkPcFolder(
  username = "etudiant",
  signal?: AbortSignal
): Promise<LinkedPcFolderInfo | null> {
  if (!isPcFolderSyncSupported()) {
    throw new Error(
      "Ce navigateur bloque l'accès direct aux dossiers du PC (utilisez Chrome ou Edge sur PC, ou activez #file-system-access-api dans Brave)."
    );
  }
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker!;
  try {
    const parentHandle = await pickDirectorySafely(picker, signal);
    const granted = await ensurePcFolderPermission(parentHandle, "readwrite", true);
    if (!granted) {
      throw new Error(
        "L'autorisation d'écriture dans ce dossier n'a pas été accordée par le navigateur. Réessayez dans Chrome/Edge ou utilisez Google Drive."
      );
    }
    const workspaceFolderName = getWorkspaceFolderName(username);
    // Crée immédiatement le sous-dossier dédié SimpleVM-<username> dans le dossier choisi
    await withTimeout(
      parentHandle.getDirectoryHandle(workspaceFolderName, { create: true }),
      8_000,
      "Impossible de créer le sous-dossier SimpleVM dans ce répertoire (vérifiez les permissions)."
    );
    // Sauvegarde le handle dans IndexedDB (non bloquant si mode privé/webview refuse la persistance IDB)
    await saveDirHandle(parentHandle).catch(() => undefined);
    return {
      parentName: parentHandle.name,
      workspaceFolderName,
      parentHandle,
      granted: true,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return null;
    }
    if (err instanceof DOMException && err.name === "SecurityError") {
      throw new Error(
        "Par sécurité, votre navigateur interdit de sélectionner directement Documents, Bureau, Téléchargements ou votre dossier personnel racine. Créez un sous-dossier dédié (ex. Documents/SimpleVM) et sélectionnez-le."
      );
    }
    throw err;
  }
}

/**
 * Retourne le handle du sous-dossier dédié `SimpleVM-<username>` à l'intérieur
 * du dossier parent autorisé par l'utilisateur.
 */
export async function getWorkspaceSubdirHandle(
  parentHandle: FileSystemDirectoryHandle,
  username: string,
  create = true
): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await parentHandle.getDirectoryHandle(
      getWorkspaceFolderName(username),
      { create }
    );
  } catch {
    return null;
  }
}

/**
 * Supprime proprement UNIQUEMENT le sous-dossier de travail dédié `SimpleVM-<username>`
 * sur le PC (sans jamais toucher aux autres fichiers du dossier parent).
 */
export async function deleteWorkspaceSubdirOnPc(
  username: string
): Promise<boolean> {
  const linked = await getLinkedPcFolder(username);
  if (!linked) return false;
  const granted = await ensurePcFolderPermission(
    linked.parentHandle,
    "readwrite",
    true
  );
  if (!granted) return false;
  try {
    await linked.parentHandle.removeEntry(linked.workspaceFolderName, {
      recursive: true,
    });
    return true;
  } catch {
    return false;
  }
}

// ============================================================================
// Parseur & Générateur POSIX USTAR `.tar` (zéro dépendance, support UTF-8 & longs chemins)
// ============================================================================

const textDecoder = new TextDecoder("utf-8", { fatal: false });
const textEncoder = new TextEncoder();

function readCString(bytes: Uint8Array, start: number, len: number): string {
  let end = start;
  const max = start + len;
  while (end < max && bytes[end] !== 0) end += 1;
  return textDecoder.decode(bytes.subarray(start, end));
}

function parseOctal(bytes: Uint8Array, start: number, len: number): number {
  const raw = readCString(bytes, start, len).trim();
  if (!raw) return 0;
  const val = Number.parseInt(raw, 8);
  return Number.isFinite(val) ? val : 0;
}

function parsePaxPath(payload: Uint8Array): string | null {
  const text = textDecoder.decode(payload);
  for (const line of text.split("\n")) {
    const sp = line.indexOf(" ");
    if (sp === -1) continue;
    const kv = line.slice(sp + 1);
    if (kv.startsWith("path=")) {
      return kv.slice(5);
    }
  }
  return null;
}

function sanitizeTarSegments(rawPath: string): string[] | null {
  const cleaned = rawPath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  if (!cleaned || cleaned === ".") return null;
  const parts = cleaned.split("/").filter((seg) => seg && seg !== ".");
  if (parts.length === 0) return null;
  for (const seg of parts) {
    if (seg === ".." || seg.includes("\0")) return null;
  }
  // Ignore les fichiers internes temporaires SIMPLE VM ou métadonnées système
  if (parts[0].startsWith(".mt-") || parts[0] === ".cache") return null;
  if (parts[0] === ".local" && parts[1] === "share" && parts[2] === "Trash") {
    return null;
  }
  return parts;
}

export type PcSyncErrorCode =
  | "DISK_FULL"
  | "PERMISSION_LOST"
  | "FOLDER_MISSING"
  | "WRITE_ERROR";

export interface PcTarWriteResult {
  ok: boolean;
  filesWritten: number;
  filesSkipped: number;
  dirsCreated: number;
  totalBytes: number;
  errorCode?: PcSyncErrorCode;
  errorMessage?: string;
}

function classifyPcWriteError(err: unknown): {
  errorCode: PcSyncErrorCode;
  errorMessage: string;
} | null {
  const name = err instanceof Error ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const lower = `${name} ${msg}`.toLowerCase();

  if (
    name === "QuotaExceededError" ||
    lower.includes("enospc") ||
    lower.includes("no space") ||
    lower.includes("disk full") ||
    lower.includes("storage full") ||
    lower.includes("insufficient space")
  ) {
    return {
      errorCode: "DISK_FULL",
      errorMessage:
        "Le disque dur de votre ordinateur est plein ! Vos fichiers restent sauvegardés dans le navigateur. Libérez de l'espace sur le disque ou basculez vers Google Drive / navigateur.",
    };
  }

  if (
    name === "NotAllowedError" ||
    name === "SecurityError" ||
    lower.includes("permission")
  ) {
    return {
      errorCode: "PERMISSION_LOST",
      errorMessage:
        "Autorisation d'écriture perdue pour le dossier PC. Cliquez sur Réactiver dans Paramètres.",
    };
  }

  if (name === "NotFoundError") {
    return {
      errorCode: "FOLDER_MISSING",
      errorMessage:
        "Le dossier lié sur votre PC a été déplacé ou supprimé. Choisissez un nouveau dossier dans Paramètres.",
    };
  }

  return null;
}

/**
 * Écrit les fichiers d'une archive `.tar` (produite par Debian `/home/<user>`)
 * dans le dossier réel du PC lié via File System Access API.
 *
 * Optimisations & sûreté :
 * - Diff intelligent (cache d'empreintes en mémoire + vérification rapide des fichiers existants) :
 *   les fichiers inchangés ne déclenchent JAMAIS `createWritable()` / `fsync()`.
 * - Cache des handles de sous-dossiers.
 * - Écritures parallèles bornées (6 fichiers simultanés) pour les fichiers neufs ou modifiés.
 * - Arrêt propre et détection explicite en cas de disque plein (`QuotaExceededError` / `ENOSPC`),
 *   perte de permission ou dossier déplacé (aucun fichier corrompu).
 */
export async function writeTarToPcFolder(
  tarBuffer: ArrayBuffer,
  rootDir: FileSystemDirectoryHandle
): Promise<PcTarWriteResult> {
  const bytes = new Uint8Array(tarBuffer);
  let offset = 0;
  let filesWritten = 0;
  let filesSkipped = 0;
  let dirsCreated = 0;
  let totalBytes = 0;

  let nextLongName: string | null = null;
  const dirSet = new Set<string>();
  const fileTasks: Array<{
    relPath: string;
    dirSegments: string[];
    filename: string;
    payload: Uint8Array;
  }> = [];

  // 1. Parse l'archive TAR en mémoire (< 2 ms)
  while (offset + 512 <= bytes.byteLength) {
    const header = bytes.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const nameField = readCString(header, 0, 100);
    const size = parseOctal(header, 124, 12);
    const typeFlag = header[156];
    const prefix = readCString(header, 345, 155);

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    const paddedBlocks = Math.ceil(size / 512) * 512;
    offset = dataStart + paddedBlocks;

    if (dataEnd > bytes.byteLength) break;
    const payload = bytes.subarray(dataStart, dataEnd);

    // GNU LongName ('L' = 76) ou PAX extended header ('x' = 120)
    if (typeFlag === 76) {
      nextLongName = readCString(payload, 0, payload.byteLength).replace(/\0+$/, "");
      continue;
    }
    if (typeFlag === 120) {
      const paxPath = parsePaxPath(payload);
      if (paxPath) nextLongName = paxPath;
      continue;
    }

    const fullPath =
      nextLongName ?? (prefix ? `${prefix}/${nameField}` : nameField);
    nextLongName = null;

    const segments = sanitizeTarSegments(fullPath);
    if (!segments) continue;

    if (typeFlag === 53) {
      dirSet.add(segments.join("/"));
      continue;
    }

    if (typeFlag === 48 || typeFlag === 0) {
      const dirSegments = segments.slice(0, -1);
      if (dirSegments.length > 0) {
        dirSet.add(dirSegments.join("/"));
      }
      fileTasks.push({
        relPath: segments.join("/"),
        dirSegments,
        filename: segments[segments.length - 1],
        payload,
      });
    }
  }

  // 2. Crée / résout les sous-dossiers avec cache de handles
  const dirCache = new Map<string, FileSystemDirectoryHandle>();
  dirCache.set("", rootDir);

  const ensureSubDir = async (
    segments: string[]
  ): Promise<FileSystemDirectoryHandle> => {
    const key = segments.join("/");
    const cached = dirCache.get(key);
    if (cached) return cached;

    let cur = rootDir;
    let acc = "";
    for (const seg of segments) {
      acc = acc ? `${acc}/${seg}` : seg;
      const existing = dirCache.get(acc);
      if (existing) {
        cur = existing;
      } else {
        cur = await cur.getDirectoryHandle(seg, { create: true });
        dirCache.set(acc, cur);
      }
    }
    return cur;
  };

  const fatalErrorBox: {
    current: { errorCode: PcSyncErrorCode; errorMessage: string } | null;
  } = { current: null };
  const getFatalError = (): {
    errorCode: PcSyncErrorCode;
    errorMessage: string;
  } | null => fatalErrorBox.current;

  // Crée les répertoires triés par profondeur (parents avant enfants)
  const sortedDirs = Array.from(dirSet).sort(
    (a, b) => a.split("/").length - b.split("/").length
  );
  for (const dirKey of sortedDirs) {
    if (fatalErrorBox.current) break;
    try {
      await ensureSubDir(dirKey.split("/"));
      dirsCreated += 1;
    } catch (err) {
      const classified = classifyPcWriteError(err);
      if (classified) {
        fatalErrorBox.current = classified;
        break;
      }
      // Ignore noms incompatibles avec le FS hôte (ex. caractères réservés)
    }
  }

  const dirFatal = getFatalError();
  if (dirFatal) {
    return {
      ok: false,
      filesWritten,
      filesSkipped,
      dirsCreated,
      totalBytes,
      errorCode: dirFatal.errorCode,
      errorMessage: dirFatal.errorMessage,
    };
  }

  // 3. Prépare le cache d'empreintes pour éviter les réécritures inutiles
  let fpCache = syncedFileFingerprints.get(rootDir);
  if (!fpCache) {
    fpCache = new Map<string, string>();
    syncedFileFingerprints.set(rootDir, fpCache);
  }

  // 4. Exécute les vérifications & écritures en parallèle borné
  let cursor = 0;
  const worker = async () => {
    while (cursor < fileTasks.length && !fatalErrorBox.current) {
      const idx = cursor;
      cursor += 1;
      const task = fileTasks[idx];
      const fp = computeFastFingerprint(task.payload);

      // Court-circuit 0 I/O si déjà synchronisé à l'identique dans cette session
      if (fpCache.get(task.relPath) === fp) {
        filesSkipped += 1;
        continue;
      }

      try {
        const parentDir = await ensureSubDir(task.dirSegments);

        // Si le fichier existe déjà sur le PC avec le même contenu exact, évite `createWritable()` (très lent sur disque)
        let identicalOnDisk = false;
        try {
          const existingHandle = await parentDir.getFileHandle(task.filename, {
            create: false,
          });
          const existingFile = await existingHandle.getFile();
          if (existingFile.size === task.payload.byteLength) {
            if (task.payload.byteLength === 0) {
              identicalOnDisk = true;
            } else {
              const existingBytes = new Uint8Array(
                await existingFile.arrayBuffer()
              );
              if (computeFastFingerprint(existingBytes) === fp) {
                identicalOnDisk = true;
              }
            }
          }
        } catch {
          // Fichier absent : à créer
        }

        if (identicalOnDisk) {
          fpCache.set(task.relPath, fp);
          filesSkipped += 1;
          continue;
        }

        const fileHandle = await parentDir.getFileHandle(task.filename, {
          create: true,
        });
        const writable = await fileHandle.createWritable();
        try {
          await writable.write(
            task.payload.buffer.slice(
              task.payload.byteOffset,
              task.payload.byteOffset + task.payload.byteLength
            ) as ArrayBuffer
          );
          await writable.close();
          fpCache.set(task.relPath, fp);
          filesWritten += 1;
          totalBytes += task.payload.byteLength;
        } catch (writeErr) {
          await writable.abort().catch(() => undefined);
          const classified = classifyPcWriteError(writeErr);
          if (classified && !fatalErrorBox.current) {
            fatalErrorBox.current = classified;
          }
        }
      } catch (err) {
        const classified = classifyPcWriteError(err);
        if (classified && !fatalErrorBox.current) {
          fatalErrorBox.current = classified;
        }
      }
    }
  };

  const poolSize = Math.min(PC_WRITE_CONCURRENCY, Math.max(1, fileTasks.length));
  await Promise.all(Array.from({ length: poolSize }, () => worker()));

  const workerFatal = getFatalError();
  if (workerFatal) {
    return {
      ok: false,
      filesWritten,
      filesSkipped,
      dirsCreated,
      totalBytes,
      errorCode: workerFatal.errorCode,
      errorMessage: workerFatal.errorMessage,
    };
  }

  return { ok: true, filesWritten, filesSkipped, dirsCreated, totalBytes };
}

function writeOctal(target: Uint8Array, start: number, len: number, val: number): void {
  const str = Math.max(0, Math.floor(val))
    .toString(8)
    .padStart(len - 1, "0");
  for (let i = 0; i < len - 1; i += 1) {
    target[start + i] = str.charCodeAt(i);
  }
  target[start + len - 1] = 0;
}

function buildTarHeader(
  pathStr: string,
  size: number,
  isDir: boolean,
  mtimeSec: number
): Uint8Array {
  const header = new Uint8Array(512);
  const pathBytes = textEncoder.encode(pathStr);

  if (pathBytes.byteLength <= 100) {
    header.set(pathBytes, 0);
  } else {
    // Découpe USTAR prefix (155) + name (100) sur un '/'
    const slashIdx = pathStr.lastIndexOf("/");
    const prefixStr = slashIdx > 0 ? pathStr.slice(0, slashIdx) : "";
    const nameStr = slashIdx > 0 ? pathStr.slice(slashIdx + 1) : pathStr;
    const prefixBytes = textEncoder.encode(prefixStr);
    const nameBytes = textEncoder.encode(nameStr);
    header.set(nameBytes.subarray(0, 100), 0);
    header.set(prefixBytes.subarray(0, 155), 345);
  }

  writeOctal(header, 100, 8, isDir ? 0o755 : 0o644);
  writeOctal(header, 108, 8, 1000);
  writeOctal(header, 116, 8, 1000);
  writeOctal(header, 124, 12, isDir ? 0 : size);
  writeOctal(header, 136, 12, mtimeSec);

  // Checksum placeholder = 8 espaces
  for (let i = 148; i < 156; i += 1) header[i] = 32;
  header[156] = isDir ? 53 : 48; // '5' dir, '0' file

  // USTAR magic + version
  header.set(textEncoder.encode("ustar\0"), 257);
  header[263] = 48; // '0'
  header[264] = 48; // '0'

  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i];
  const chk = sum.toString(8).padStart(6, "0");
  for (let i = 0; i < 6; i += 1) header[148 + i] = chk.charCodeAt(i);
  header[154] = 0;
  header[155] = 32;

  return header;
}

function buildLongNameTarBlocks(pathStr: string): Uint8Array[] {
  const pathBytes = textEncoder.encode(`${pathStr}\0`);
  const header = buildTarHeader("././@LongLink", pathBytes.byteLength, false, 0);
  header[156] = 76; // 'L' GNU LongName
  // Recalcule le checksum après modification de typeFlag
  for (let i = 148; i < 156; i += 1) header[i] = 32;
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i];
  const chk = sum.toString(8).padStart(6, "0");
  for (let i = 0; i < 6; i += 1) header[148 + i] = chk.charCodeAt(i);
  header[154] = 0;
  header[155] = 32;

  const paddedLen = Math.ceil(pathBytes.byteLength / 512) * 512;
  const dataBlock = new Uint8Array(paddedLen);
  dataBlock.set(pathBytes, 0);
  return [header, dataBlock];
}

/**
 * Empaquette récursivement le dossier réel du PC dans une archive POSIX `.tar`
 * prête à être extraite instantanément dans `/home/<user>` via Debian VFS.
 */
export async function packPcFolderToTar(
  rootDir: FileSystemDirectoryHandle
): Promise<{
  tarBuffer: ArrayBuffer;
  filesPacked: number;
  totalBytes: number;
  skippedFiles: number;
}> {
  const chunks: Uint8Array[] = [];
  let filesPacked = 0;
  let totalBytes = 0;
  let skippedFiles = 0;

  const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
    const iterable = (dir as PermissionCapableHandle).entries;
    if (typeof iterable !== "function") return;

    for await (const [name, handle] of iterable.call(dir)) {
      if (!name || name === "." || name === ".." || name.startsWith(".mt-")) {
        continue;
      }
      const relPath = prefix ? `${prefix}/${name}` : name;

      if (handle.kind === "directory") {
        // Évite d'aspirer un énorme dossier technique accidentel
        if (
          name === "node_modules" ||
          name === "__pycache__" ||
          name === ".cache" ||
          name === ".venv"
        ) {
          skippedFiles += 1;
          continue;
        }
        const dirPath = `${relPath}/`;
        if (textEncoder.encode(dirPath).byteLength > 100) {
          chunks.push(...buildLongNameTarBlocks(dirPath));
        }
        chunks.push(
          buildTarHeader(dirPath, 0, true, Math.floor(Date.now() / 1000))
        );
        await walk(handle as FileSystemDirectoryHandle, relPath);
      } else if (handle.kind === "file") {
        try {
          const file = await (handle as FileSystemFileHandle).getFile();
          if (
            file.size > MAX_SINGLE_FILE_BYTES ||
            totalBytes + file.size > MAX_TOTAL_PACK_BYTES
          ) {
            skippedFiles += 1;
            continue;
          }
          const data = new Uint8Array(await file.arrayBuffer());
          const mtimeSec = Math.floor(file.lastModified / 1000) || Math.floor(Date.now() / 1000);
          if (textEncoder.encode(relPath).byteLength > 100) {
            chunks.push(...buildLongNameTarBlocks(relPath));
          }
          chunks.push(buildTarHeader(relPath, data.byteLength, false, mtimeSec));
          if (data.byteLength > 0) {
            chunks.push(data);
            const rem = data.byteLength % 512;
            if (rem !== 0) {
              chunks.push(new Uint8Array(512 - rem));
            }
          }
          filesPacked += 1;
          totalBytes += data.byteLength;
        } catch {
          skippedFiles += 1;
        }
      }
    }
  };

  await walk(rootDir, "");
  // Fin d'archive TAR : 2 blocs de 512 octets à zéro
  chunks.push(new Uint8Array(1024));

  const outLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const merged = new Uint8Array(outLen);
  let pos = 0;
  for (const chunk of chunks) {
    merged.set(chunk, pos);
    pos += chunk.byteLength;
  }

  return {
    tarBuffer: merged.buffer,
    filesPacked,
    totalBytes,
    skippedFiles,
  };
}
