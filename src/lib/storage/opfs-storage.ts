import { V86_LOCAL_ASSETS } from "@/lib/config";
import type {
  AssetDownloadProgress,
  SavedSessionMetadata,
  StoragePreferenceMode,
  StorageUsageReport,
  UserHomeArchiveMetadata,
} from "@/types/vm";

const OPFS_DIR_NAME = "mysterious-terminal";
const IDB_NAME = "mysterious-terminal-storage";
const IDB_VERSION = 1;
const IDB_STORE = "files";

export const CURRENT_SESSION_VERSION = 4;

export function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException) {
    if (
      err.name === "QuotaExceededError" ||
      err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      err.code === 22
    ) {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /quota|no space|enospc|disk full|storage full/i.test(msg);
}

export const STORAGE_FILES = {
  diskImage: "debian12-disk.img",
  diskMeta: "debian12-disk.meta.json",
  initialState: "debian12-init.state",
  initialStateMeta: "debian12-init.meta.json",
  userSessionState: "user-session.state",
  userSessionMeta: "user-session.meta.json",
  userHomeArchive: "user-home.tar.gz",
  userHomeMeta: "user-home.meta.json",
  seabios: "seabios.bin",
  vgabios: "vgabios.bin",
} as const;

export interface CachedAssetMeta {
  sourceUrl: string;
  label: string;
  sizeBytes: number;
  sha256: string | null;
  updatedAt: string;
}

type StorageBackend = "opfs" | "indexeddb" | "none";

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB non disponible dans ce navigateur."));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("Échec d'ouverture IndexedDB."));
  });
}

async function idbGet(key: string): Promise<ArrayBuffer | null> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readonly");
    const store = tx.objectStore(IDB_STORE);
    const req = store.get(key);
    req.onsuccess = () => {
      const val = req.result;
      if (val instanceof ArrayBuffer) resolve(val);
      else if (val instanceof Uint8Array)
        resolve(val.buffer.slice(val.byteOffset, val.byteOffset + val.byteLength) as ArrayBuffer);
      else resolve(null);
    };
    req.onerror = () => reject(req.error ?? new Error(`Lecture IDB ${key}`));
  });
}

async function idbPut(key: string, data: ArrayBuffer): Promise<void> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    const store = tx.objectStore(IDB_STORE);
    store.put(data, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`Écriture IDB ${key}`));
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    const store = tx.objectStore(IDB_STORE);
    store.delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`Suppression IDB ${key}`));
  });
}

async function idbGetSize(key: string): Promise<number> {
  const buf = await idbGet(key).catch(() => null);
  return buf ? buf.byteLength : 0;
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  try {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

function concatChunks(chunks: Uint8Array[], totalLength: number): ArrayBuffer {
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

async function maybeGunzipBuffer(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(buffer);
  const isGzip = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!isGzip) return buffer;
  if (typeof DecompressionStream === "undefined") {
    throw new Error(
      "Ce navigateur ne supporte pas DecompressionStream('gzip') pour le snapshot rapide."
    );
  }
  const stream = new Blob([buffer])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).arrayBuffer();
}

class OPFSStorageManager {
  private backendPromise: Promise<StorageBackend> | null = null;

  public async detectBackend(): Promise<StorageBackend> {
    if (typeof window === "undefined") return "none";
    if (this.backendPromise) return this.backendPromise;

    this.backendPromise = (async () => {
      try {
        if (navigator.storage && typeof navigator.storage.getDirectory === "function") {
          const root = await navigator.storage.getDirectory();
          const dir = await root.getDirectoryHandle(OPFS_DIR_NAME, {
            create: true,
          });
          // Vérifie la capacité d'écriture réelle (certains modes privés bloquent createWritable)
          const probe = await dir.getFileHandle(".probe", { create: true });
          const writable = await probe.createWritable();
          await writable.write(new Uint8Array([1]));
          await writable.close();
          await dir.removeEntry(".probe").catch(() => undefined);
          return "opfs";
        }
      } catch {
        // Repli propre vers IndexedDB
      }

      try {
        await openIdb();
        return "indexeddb";
      } catch {
        return "none";
      }
    })();

    return this.backendPromise;
  }

  private async getOpfsDir(): Promise<FileSystemDirectoryHandle> {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
  }

  /**
   * Protège le cache OPFS/IndexedDB contre la purge automatique du navigateur.
   */
  public async requestPersistence(): Promise<boolean> {
    if (typeof navigator === "undefined" || !navigator.storage) return false;
    try {
      if (typeof navigator.storage.persisted === "function") {
        const already = await navigator.storage.persisted();
        if (already) return true;
      }
      if (typeof navigator.storage.persist === "function") {
        return await navigator.storage.persist();
      }
    } catch {
      // Ignore browser permission rejection
    }
    return false;
  }

  public async readFileHandle(filename: string): Promise<File | null> {
    const backend = await this.detectBackend();
    if (backend !== "opfs") return null;
    try {
      const dir = await this.getOpfsDir();
      const handle = await dir.getFileHandle(filename);
      const file = await handle.getFile();
      return file.size > 0 ? file : null;
    } catch {
      return null;
    }
  }

  /**
   * Retourne un handle `File` OPFS paresseux (0 octet chargé en RAM JS)
   * si l'image Debian 12 est déjà présente en cache local.
   */
  public async getCachedDiskFile(expectedUrl?: string): Promise<{
    file: File;
    meta: CachedAssetMeta | null;
  } | null> {
    const file = await this.readFileHandle(STORAGE_FILES.diskImage);
    if (!file) return null;

    const meta = await this.readJson<CachedAssetMeta>(STORAGE_FILES.diskMeta);
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;

    if (!expectedUrl || meta?.sourceUrl === expectedUrl || isOffline) {
      return { file, meta };
    }
    return null;
  }

  /**
   * Récupère la taille distante via HTTP HEAD pour activer le streaming Range `async: true`.
   */
  public async probeRemoteFileSize(url: string): Promise<number | null> {
    try {
      const res = await fetch(url, {
        method: "HEAD",
        mode: "cors",
        credentials: "omit",
      });
      if (!res.ok) return null;
      const len = res.headers.get("content-length");
      const parsed = len ? Number.parseInt(len, 10) : NaN;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    } catch {
      return null;
    }
  }

  public async readBuffer(filename: string): Promise<ArrayBuffer | null> {
    const backend = await this.detectBackend();
    if (backend === "opfs") {
      try {
        const dir = await this.getOpfsDir();
        const handle = await dir.getFileHandle(filename);
        const file = await handle.getFile();
        return await file.arrayBuffer();
      } catch {
        return null;
      }
    }
    if (backend === "indexeddb") {
      return idbGet(filename).catch(() => null);
    }
    return null;
  }

  public async writeBuffer(
    filename: string,
    data: ArrayBuffer
  ): Promise<void> {
    const backend = await this.detectBackend();
    if (backend === "opfs") {
      const dir = await this.getOpfsDir();
      const handle = await dir.getFileHandle(filename, { create: true });
      const writable = await handle.createWritable();
      try {
        await writable.write(data);
        await writable.close();
      } catch (err) {
        await writable.abort().catch(() => undefined);
        throw err;
      }
      return;
    }
    if (backend === "indexeddb") {
      await idbPut(filename, data);
    }
  }

  public async deleteFile(filename: string): Promise<void> {
    const backend = await this.detectBackend();
    if (backend === "opfs") {
      try {
        const dir = await this.getOpfsDir();
        await dir.removeEntry(filename);
      } catch {
        // Fichier déjà absent
      }
      return;
    }
    if (backend === "indexeddb") {
      await idbDelete(filename).catch(() => undefined);
    }
  }

  public async getFileSize(filename: string): Promise<number> {
    const backend = await this.detectBackend();
    if (backend === "opfs") {
      try {
        const dir = await this.getOpfsDir();
        const handle = await dir.getFileHandle(filename);
        const file = await handle.getFile();
        return file.size;
      } catch {
        return 0;
      }
    }
    if (backend === "indexeddb") {
      return idbGetSize(filename);
    }
    return 0;
  }

  public async readJson<T>(filename: string): Promise<T | null> {
    const buf = await this.readBuffer(filename);
    if (!buf) return null;
    try {
      const text = new TextDecoder("utf-8").decode(buf);
      return JSON.parse(text) as T;
    } catch {
      return null;
    }
  }

  public async writeJson(filename: string, value: unknown): Promise<void> {
    const encoded = new TextEncoder().encode(JSON.stringify(value));
    const buffer = encoded.buffer.slice(
      encoded.byteOffset,
      encoded.byteOffset + encoded.byteLength
    ) as ArrayBuffer;
    await this.writeBuffer(filename, buffer);
  }

  /**
   * Télécharge un fichier en streaming avec progression temps réel (Mo / %)
   * et écriture directe dans OPFS (ou repli IndexedDB).
   */
  public async downloadAndCacheAsset(params: {
    url: string;
    filename: string;
    metaFilename: string;
    label: string;
    expectedSizeBytes?: number | null;
    expectedSha256?: string | null;
    onProgress?: (progress: AssetDownloadProgress) => void;
  }): Promise<ArrayBuffer> {
    const response = await fetch(params.url, {
      mode: "cors",
      credentials: "omit",
    });

    if (!response.ok) {
      throw new Error(
        `Échec HTTP ${response.status} lors du téléchargement de ${params.label}.`
      );
    }

    const headerLen = response.headers.get("content-length");
    const parsedHeaderLen = headerLen ? Number.parseInt(headerLen, 10) : NaN;
    const totalBytes =
      Number.isFinite(parsedHeaderLen) && parsedHeaderLen > 0
        ? parsedHeaderLen
        : params.expectedSizeBytes ?? null;

    const backend = await this.detectBackend();
    let opfsWritable: FileSystemWritableFileStream | null = null;

    if (backend === "opfs") {
      const dir = await this.getOpfsDir();
      const handle = await dir.getFileHandle(params.filename, { create: true });
      opfsWritable = await handle.createWritable();
    }

    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;

    try {
      if (response.body) {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          loadedBytes += value.byteLength;
          chunks.push(value);
          if (opfsWritable) {
            await opfsWritable.write(
              value.buffer.slice(
                value.byteOffset,
                value.byteOffset + value.byteLength
              ) as ArrayBuffer
            );
          }

          params.onProgress?.({
            assetName: params.label,
            loadedBytes,
            totalBytes,
            percent:
              totalBytes && totalBytes > 0
                ? Math.min(100, Math.round((loadedBytes / totalBytes) * 100))
                : null,
            fromCache: false,
          });
        }
      } else {
        const fullBuffer = await response.arrayBuffer();
        loadedBytes = fullBuffer.byteLength;
        chunks.push(new Uint8Array(fullBuffer));
        if (opfsWritable) {
          await opfsWritable.write(fullBuffer);
        }
        params.onProgress?.({
          assetName: params.label,
          loadedBytes,
          totalBytes: totalBytes ?? loadedBytes,
          percent: 100,
          fromCache: false,
        });
      }

      if (opfsWritable) {
        await opfsWritable.close();
        opfsWritable = null;
      }
    } catch (err) {
      if (opfsWritable) {
        await opfsWritable.abort().catch(() => undefined);
      }
      throw err;
    }

    const mergedBuffer = concatChunks(chunks, loadedBytes);

    if (params.expectedSha256) {
      const actualHash = await computeSha256Hex(mergedBuffer);
      if (
        actualHash &&
        actualHash.toLowerCase() !== params.expectedSha256.toLowerCase()
      ) {
        await this.deleteFile(params.filename);
        throw new Error(
          `Empreinte SHA-256 invalide pour ${params.label} (fichier corrompu ou modifié).`
        );
      }
    }

    if (backend === "indexeddb") {
      await this.writeBuffer(params.filename, mergedBuffer);
    }

    const meta: CachedAssetMeta = {
      sourceUrl: params.url,
      label: params.label,
      sizeBytes: mergedBuffer.byteLength,
      sha256: params.expectedSha256 ?? null,
      updatedAt: new Date().toISOString(),
    };
    await this.writeJson(params.metaFilename, meta);
    void this.requestPersistence();

    return mergedBuffer;
  }

  /**
   * Garantit la disponibilité locale de l'image Debian 12 (OPFS en priorité -> réseau).
   */
  public async ensureDebianImage(params: {
    url: string;
    expectedSizeBytes?: number | null;
    expectedSha256?: string | null;
    onProgress?: (progress: AssetDownloadProgress) => void;
  }): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
    const cachedMeta = await this.readJson<CachedAssetMeta>(
      STORAGE_FILES.diskMeta
    );
    const cachedBuffer = await this.readBuffer(STORAGE_FILES.diskImage);

    // Utilise le cache OPFS si l'URL correspond ou si le navigateur est hors-ligne
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    if (
      cachedBuffer &&
      cachedBuffer.byteLength > 0 &&
      (!params.url || cachedMeta?.sourceUrl === params.url || isOffline)
    ) {
      params.onProgress?.({
        assetName: cachedMeta?.label || "Debian Linux",
        loadedBytes: cachedBuffer.byteLength,
        totalBytes: cachedBuffer.byteLength,
        percent: 100,
        fromCache: true,
      });
      return { buffer: cachedBuffer, fromCache: true };
    }

    if (!params.url) {
      throw new Error("Aucune image Debian en cache et aucune URL configurée.");
    }

    const buffer = await this.downloadAndCacheAsset({
      url: params.url,
      filename: STORAGE_FILES.diskImage,
      metaFilename: STORAGE_FILES.diskMeta,
      label: "Debian Linux",
      expectedSizeBytes: params.expectedSizeBytes,
      expectedSha256: params.expectedSha256,
      onProgress: params.onProgress,
    });
    return { buffer, fromCache: false };
  }

  /**
   * Garantit la disponibilité locale du snapshot de démarrage rapide (optionnel).
   * Retourne `null` sans faire échouer le démarrage si indisponible.
   */
  public async ensureInitialState(params: {
    url: string;
    onProgress?: (progress: AssetDownloadProgress) => void;
  }): Promise<ArrayBuffer | null> {
    if (!params.url) return null;

    const cachedMeta = await this.readJson<CachedAssetMeta>(
      STORAGE_FILES.initialStateMeta
    );
    const cachedBuffer = await this.readBuffer(STORAGE_FILES.initialState);
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;

    if (
      cachedBuffer &&
      cachedBuffer.byteLength > 0 &&
      (cachedMeta?.sourceUrl === params.url || isOffline)
    ) {
      params.onProgress?.({
        assetName: "Snapshot démarrage rapide",
        loadedBytes: cachedBuffer.byteLength,
        totalBytes: cachedBuffer.byteLength,
        percent: 100,
        fromCache: true,
      });
      return await maybeGunzipBuffer(cachedBuffer);
    }

    if (isOffline) return null;

    try {
      const raw = await this.downloadAndCacheAsset({
        url: params.url,
        filename: STORAGE_FILES.initialState,
        metaFilename: STORAGE_FILES.initialStateMeta,
        label: "Snapshot démarrage rapide",
        onProgress: params.onProgress,
      });
      return await maybeGunzipBuffer(raw);
    } catch {
      return null;
    }
  }

  /**
   * Met en cache une image disque Debian fournie localement par l'utilisateur
   * en streaming dans OPFS (sans charger 1,5 Go en RAM JS) et renvoie un handle `File`.
   */
  public async cacheLocalDiskImage(
    file: File,
    onProgress?: (progress: AssetDownloadProgress) => void
  ): Promise<{ file: File }> {
    const backend = await this.detectBackend();
    onProgress?.({
      assetName: file.name,
      loadedBytes: 0,
      totalBytes: file.size,
      percent: 0,
      fromCache: false,
    });

    if (backend === "opfs" && typeof file.stream === "function") {
      try {
        const dir = await this.getOpfsDir();
        const handle = await dir.getFileHandle(STORAGE_FILES.diskImage, {
          create: true,
        });
        const writable = await handle.createWritable();
        const reader = file.stream().getReader();
        let loadedBytes = 0;

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            await writable.write(
              value.buffer.slice(
                value.byteOffset,
                value.byteOffset + value.byteLength
              ) as ArrayBuffer
            );
            loadedBytes += value.byteLength;
            onProgress?.({
              assetName: file.name,
              loadedBytes,
              totalBytes: file.size,
              percent:
                file.size > 0
                  ? Math.min(100, Math.round((loadedBytes / file.size) * 100))
                  : null,
              fromCache: false,
            });
          }
          await writable.close();
        } catch (err) {
          await writable.abort().catch(() => undefined);
          throw err;
        }

        await this.writeJson(STORAGE_FILES.diskMeta, {
          sourceUrl: `local://${file.name}`,
          label: file.name,
          sizeBytes: file.size,
          sha256: null,
          updatedAt: new Date().toISOString(),
        } satisfies CachedAssetMeta);
        void this.requestPersistence();

        const cachedFile = await handle.getFile();
        return { file: cachedFile };
      } catch {
        // Repli propre : utilise directement le File local en mode async: true (0 Go RAM)
      }
    }

    onProgress?.({
      assetName: file.name,
      loadedBytes: file.size,
      totalBytes: file.size,
      percent: 100,
      fromCache: false,
    });
    return { file };
  }

  public async cacheLocalInitialState(file: File): Promise<ArrayBuffer> {
    const buffer = await file.arrayBuffer();
    await this.writeBuffer(STORAGE_FILES.initialState, buffer);
    await this.writeJson(STORAGE_FILES.initialStateMeta, {
      sourceUrl: `local://${file.name}`,
      label: file.name,
      sizeBytes: buffer.byteLength,
      sha256: null,
      updatedAt: new Date().toISOString(),
    } satisfies CachedAssetMeta);
    return buffer;
  }

  public async hasCachedDiskImage(): Promise<boolean> {
    const size = await this.getFileSize(STORAGE_FILES.diskImage);
    return size > 0;
  }

  public async getCachedDiskMeta(): Promise<CachedAssetMeta | null> {
    return this.readJson<CachedAssetMeta>(STORAGE_FILES.diskMeta);
  }

  /**
   * Précharge et met en cache les BIOS (SeaBIOS & VGABIOS) dans OPFS
   * pour un boot 100% autonome en mode avion.
   */
  public async ensureBiosAssets(): Promise<{
    biosBuffer?: ArrayBuffer;
    vgaBiosBuffer?: ArrayBuffer;
  }> {
    const [cachedSea, cachedVga] = await Promise.all([
      this.readBuffer(STORAGE_FILES.seabios),
      this.readBuffer(STORAGE_FILES.vgabios),
    ]);

    let biosBuffer = cachedSea ?? undefined;
    let vgaBiosBuffer = cachedVga ?? undefined;

    if (!biosBuffer) {
      try {
        const res = await fetch(V86_LOCAL_ASSETS.biosPath);
        if (res.ok) {
          biosBuffer = await res.arrayBuffer();
          await this.writeBuffer(STORAGE_FILES.seabios, biosBuffer);
        }
      } catch {
        // Laisse v86 résoudre via SW si besoin
      }
    }

    if (!vgaBiosBuffer) {
      try {
        const res = await fetch(V86_LOCAL_ASSETS.vgaBiosPath);
        if (res.ok) {
          vgaBiosBuffer = await res.arrayBuffer();
          await this.writeBuffer(STORAGE_FILES.vgabios, vgaBiosBuffer);
        }
      } catch {
        // Laisse v86 résoudre via SW si besoin
      }
    }

    return { biosBuffer, vgaBiosBuffer };
  }

  /**
   * Purge automatiquement tout cache OPFS incompatible avec la nouvelle image Debian
   * lorsque le navigateur est en ligne (sans jamais effacer hors-ligne).
   * Retourne les identifiants de l'ancienne session pour pouvoir les préserver.
   */
  public async purgeIncompatibleLegacyCaches(params: {
    expectedDiskSha256?: string | null;
    expectedStateUrl?: string;
  }): Promise<{
    purgedSession: boolean;
    purgedDisk: boolean;
    purgedInitState: boolean;
    preservedCredentials: { username: string; hostname: string } | null;
  }> {
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    if (isOffline) {
      return {
        purgedSession: false,
        purgedDisk: false,
        purgedInitState: false,
        preservedCredentials: null,
      };
    }

    let purgedSession = false;
    let purgedDisk = false;
    let purgedInitState = false;
    let preservedCredentials: { username: string; hostname: string } | null = null;

    const sessionMeta = await this.readJson<SavedSessionMetadata>(
      STORAGE_FILES.userSessionMeta
    );
    if (sessionMeta) {
      const shaMismatch = Boolean(
        params.expectedDiskSha256 &&
          sessionMeta.imageSha256 !== params.expectedDiskSha256
      );
      if (sessionMeta.version < CURRENT_SESSION_VERSION || shaMismatch) {
        if (sessionMeta.username && sessionMeta.hostname) {
          preservedCredentials = {
            username: sessionMeta.username,
            hostname: sessionMeta.hostname,
          };
        }
        await this.clearSavedSession();
        purgedSession = true;
      }
    }

    const diskMeta = await this.readJson<CachedAssetMeta>(STORAGE_FILES.diskMeta);
    if (
      diskMeta &&
      params.expectedDiskSha256 &&
      diskMeta.sha256 !== params.expectedDiskSha256
    ) {
      await Promise.all([
        this.deleteFile(STORAGE_FILES.diskImage),
        this.deleteFile(STORAGE_FILES.diskMeta),
      ]);
      purgedDisk = true;
    }

    const initMeta = await this.readJson<CachedAssetMeta>(
      STORAGE_FILES.initialStateMeta
    );
    if (
      initMeta &&
      params.expectedStateUrl &&
      initMeta.sourceUrl !== params.expectedStateUrl
    ) {
      await Promise.all([
        this.deleteFile(STORAGE_FILES.initialState),
        this.deleteFile(STORAGE_FILES.initialStateMeta),
      ]);
      purgedInitState = true;
    }

    return {
      purgedSession,
      purgedDisk,
      purgedInitState,
      preservedCredentials,
    };
  }

  /**
   * Enregistre un snapshot de session utilisateur (`save_state()`) dans OPFS.
   */
  public async saveUserSession(
    stateBuffer: ArrayBuffer,
    info: {
      sessionName?: string;
      username: string;
      hostname: string;
      imageSha256?: string | null;
      storageMode?: StoragePreferenceMode;
      storageLabel?: string;
    }
  ): Promise<SavedSessionMetadata> {
    await this.writeBuffer(STORAGE_FILES.userSessionState, stateBuffer);
    const metadata: SavedSessionMetadata = {
      id: "default-session",
      sessionName: info.sessionName?.trim() || undefined,
      username: info.username.trim(),
      hostname: info.hostname.trim(),
      updatedAt: new Date().toISOString(),
      stateSizeBytes: stateBuffer.byteLength,
      version: CURRENT_SESSION_VERSION,
      imageSha256: info.imageSha256 ?? null,
      storageMode: info.storageMode,
      storageLabel: info.storageLabel,
    };
    await this.writeJson(STORAGE_FILES.userSessionMeta, metadata);
    void this.requestPersistence();
    return metadata;
  }

  /**
   * Met à jour le nom / l'emplacement affiché dans les métadonnées locales sans réécrire les binaires.
   */
  public async patchSavedSessionMetadata(patch: {
    sessionName?: string;
    storageMode?: StoragePreferenceMode;
    storageLabel?: string;
  }): Promise<void> {
    const [sessionMeta, homeMeta] = await Promise.all([
      this.readJson<SavedSessionMetadata>(STORAGE_FILES.userSessionMeta),
      this.readJson<UserHomeArchiveMetadata>(STORAGE_FILES.userHomeMeta),
    ]);
    if (sessionMeta) {
      await this.writeJson(STORAGE_FILES.userSessionMeta, {
        ...sessionMeta,
        ...(patch.sessionName !== undefined
          ? { sessionName: patch.sessionName.trim() || undefined }
          : {}),
        ...(patch.storageMode !== undefined
          ? { storageMode: patch.storageMode }
          : {}),
        ...(patch.storageLabel !== undefined
          ? { storageLabel: patch.storageLabel }
          : {}),
      });
    }
    if (homeMeta) {
      await this.writeJson(STORAGE_FILES.userHomeMeta, {
        ...homeMeta,
        ...(patch.sessionName !== undefined
          ? { sessionName: patch.sessionName.trim() || undefined }
          : {}),
        ...(patch.storageMode !== undefined
          ? { storageMode: patch.storageMode }
          : {}),
        ...(patch.storageLabel !== undefined
          ? { storageLabel: patch.storageLabel }
          : {}),
      });
    }
  }

  public async getSavedSessionMetadata(): Promise<SavedSessionMetadata | null> {
    const meta = await this.readJson<SavedSessionMetadata>(
      STORAGE_FILES.userSessionMeta
    );
    if (!meta) return null;
    const stateSize = await this.getFileSize(STORAGE_FILES.userSessionState);
    if (stateSize <= 0) return null;
    return { ...meta, stateSizeBytes: stateSize };
  }

  public async loadUserSession(): Promise<{
    buffer: ArrayBuffer;
    metadata: SavedSessionMetadata;
  } | null> {
    const metadata = await this.getSavedSessionMetadata();
    if (!metadata) return null;
    const buffer = await this.readBuffer(STORAGE_FILES.userSessionState);
    if (!buffer || buffer.byteLength === 0) return null;
    return { buffer, metadata };
  }

  public async clearSavedSession(): Promise<void> {
    await Promise.all([
      this.deleteFile(STORAGE_FILES.userSessionState),
      this.deleteFile(STORAGE_FILES.userSessionMeta),
    ]);
  }

  /**
   * Sauvegarde durablement l'archive portable `/home/<user>` (.tar.gz) dans OPFS,
   * totalement indépendante de l'image disque Debian (survit à 100% des mises à jour forcées).
   */
  public async saveUserHomeArchive(
    archiveBuffer: ArrayBuffer,
    info: {
      sessionName?: string;
      username: string;
      hostname: string;
      storageMode?: StoragePreferenceMode;
      storageLabel?: string;
    }
  ): Promise<UserHomeArchiveMetadata> {
    await this.writeBuffer(STORAGE_FILES.userHomeArchive, archiveBuffer);
    const metadata: UserHomeArchiveMetadata = {
      sessionName: info.sessionName?.trim() || undefined,
      username: info.username.trim(),
      hostname: info.hostname.trim(),
      updatedAt: new Date().toISOString(),
      sizeBytes: archiveBuffer.byteLength,
      storageMode: info.storageMode,
      storageLabel: info.storageLabel,
    };
    await this.writeJson(STORAGE_FILES.userHomeMeta, metadata);
    void this.requestPersistence();
    return metadata;
  }

  public async getUserHomeArchiveMetadata(): Promise<UserHomeArchiveMetadata | null> {
    const meta = await this.readJson<UserHomeArchiveMetadata>(
      STORAGE_FILES.userHomeMeta
    );
    if (!meta) return null;
    const size = await this.getFileSize(STORAGE_FILES.userHomeArchive);
    if (size <= 0) return null;
    return { ...meta, sizeBytes: size };
  }

  public async loadUserHomeArchive(): Promise<{
    buffer: ArrayBuffer;
    metadata: UserHomeArchiveMetadata;
  } | null> {
    const metadata = await this.getUserHomeArchiveMetadata();
    if (!metadata) return null;
    const buffer = await this.readBuffer(STORAGE_FILES.userHomeArchive);
    if (!buffer || buffer.byteLength === 0) return null;
    return { buffer, metadata };
  }

  public async clearUserHomeArchive(): Promise<void> {
    await Promise.all([
      this.deleteFile(STORAGE_FILES.userHomeArchive),
      this.deleteFile(STORAGE_FILES.userHomeMeta),
    ]);
  }

  public async clearAllCachedAssets(): Promise<void> {
    await Promise.all(
      Object.values(STORAGE_FILES).map((file) => this.deleteFile(file))
    );
  }

  public async getStorageUsageReport(): Promise<StorageUsageReport> {
    const backend = await this.detectBackend();
    let persisted = false;
    let usageBytes = 0;
    let quotaBytes = 0;

    if (typeof navigator !== "undefined" && navigator.storage) {
      try {
        if (typeof navigator.storage.persisted === "function") {
          persisted = await navigator.storage.persisted();
        }
        if (typeof navigator.storage.estimate === "function") {
          const est = await navigator.storage.estimate();
          usageBytes = est.usage ?? 0;
          quotaBytes = est.quota ?? 0;
        }
      } catch {
        // Ignore browser quota estimation issues
      }
    }

    const [
      cachedImageBytes,
      cachedStateBytes,
      savedSessionBytes,
      savedHomeBytes,
    ] = await Promise.all([
      this.getFileSize(STORAGE_FILES.diskImage),
      this.getFileSize(STORAGE_FILES.initialState),
      this.getFileSize(STORAGE_FILES.userSessionState),
      this.getFileSize(STORAGE_FILES.userHomeArchive),
    ]);

    const computedLocal =
      cachedImageBytes + cachedStateBytes + savedSessionBytes + savedHomeBytes;

    return {
      backend,
      persisted,
      usageBytes: Math.max(usageBytes, computedLocal),
      quotaBytes,
      cachedImageBytes,
      cachedStateBytes,
      savedSessionBytes,
      savedHomeBytes,
    };
  }
}

export const opfsStorage = new OPFSStorageManager();
