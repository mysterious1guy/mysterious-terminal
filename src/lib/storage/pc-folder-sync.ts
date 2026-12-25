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

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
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
  });
}

async function saveDirHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await openHandleDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(HANDLE_STORE, "readwrite");
    tx.objectStore(HANDLE_STORE).put(handle, LINKED_DIR_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Écriture handle échouée."));
  });
}

async function loadDirHandle(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openHandleDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(HANDLE_STORE, "readonly");
      const req = tx.objectStore(HANDLE_STORE).get(LINKED_DIR_KEY);
      req.onsuccess = () => {
        const res = req.result;
        resolve(res && typeof res === "object" && "kind" in res ? res : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function unlinkPcFolder(): Promise<void> {
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(HANDLE_STORE, "readwrite");
      tx.objectStore(HANDLE_STORE).delete(LINKED_DIR_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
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
      const state = await h.queryPermission({ mode });
      if (state === "granted") return true;
    }
    if (promptUser && typeof h.requestPermission === "function") {
      const state = await h.requestPermission({ mode });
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
  return {
    parentName: parentHandle.name,
    workspaceFolderName: getWorkspaceFolderName(username),
    parentHandle,
    granted,
  };
}

export async function pickAndLinkPcFolder(
  username = "etudiant"
): Promise<LinkedPcFolderInfo | null> {
  if (!isPcFolderSyncSupported()) {
    throw new Error(
      "Ce navigateur bloque l'accès direct aux dossiers du PC (utilisez Chrome ou Edge sur PC, ou activez #file-system-access-api dans Brave)."
    );
  }
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker!;
  try {
    const parentHandle = await picker({
      id: "simple-vm-home",
      mode: "readwrite",
      startIn: "documents",
    });
    const granted = await ensurePcFolderPermission(parentHandle, "readwrite", true);
    if (!granted) return null;
    const workspaceFolderName = getWorkspaceFolderName(username);
    // Crée immédiatement le sous-dossier dédié SimpleVM-<username> dans le dossier choisi
    await parentHandle.getDirectoryHandle(workspaceFolderName, { create: true });
    await saveDirHandle(parentHandle);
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

/**
 * Écrit les fichiers d'une archive `.tar` (produite par Debian `/home/<user>`)
 * dans le dossier réel du PC lié via File System Access API.
 */
export async function writeTarToPcFolder(
  tarBuffer: ArrayBuffer,
  rootDir: FileSystemDirectoryHandle
): Promise<{ filesWritten: number; dirsCreated: number; totalBytes: number }> {
  const bytes = new Uint8Array(tarBuffer);
  let offset = 0;
  let filesWritten = 0;
  let dirsCreated = 0;
  let totalBytes = 0;

  let nextLongName: string | null = null;

  const ensureSubDir = async (segments: string[]): Promise<FileSystemDirectoryHandle> => {
    let cur = rootDir;
    for (const seg of segments) {
      cur = await cur.getDirectoryHandle(seg, { create: true });
    }
    return cur;
  };

  while (offset + 512 <= bytes.byteLength) {
    const header = bytes.subarray(offset, offset + 512);
    // Fin d'archive : bloc de zéros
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

    // Dossier ('5' = 53)
    if (typeFlag === 53) {
      try {
        await ensureSubDir(segments);
        dirsCreated += 1;
      } catch {
        // Ignore noms incompatibles avec le FS hôte (ex. caractères Windows réservés)
      }
      continue;
    }

    // Fichier régulier ('0' = 48 ou 0)
    if (typeFlag === 48 || typeFlag === 0) {
      try {
        const parentDir = await ensureSubDir(segments.slice(0, -1));
        const filename = segments[segments.length - 1];
        const fileHandle = await parentDir.getFileHandle(filename, {
          create: true,
        });
        const writable = await fileHandle.createWritable();
        try {
          await writable.write(
            payload.buffer.slice(
              payload.byteOffset,
              payload.byteOffset + payload.byteLength
            ) as ArrayBuffer
          );
          await writable.close();
          filesWritten += 1;
          totalBytes += payload.byteLength;
        } catch {
          await writable.abort().catch(() => undefined);
        }
      } catch {
        // Ignore fichier non écrivable
      }
    }
  }

  return { filesWritten, dirsCreated, totalBytes };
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
        // Évite d'aspirer un énorme dossier node_modules accidentel
        if (name === "node_modules") {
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
