import type { SavedSessionMetadata } from "@/types/vm";

/**
 * Format binaire portable `.mt-session` pour Exporter / Importer une session Debian :
 * [0..3]  : Magic ASCII "MTSE"
 * [4]     : Version du format (1)
 * [5]     : Flags (bit 0 = payload compressé gzip)
 * [6..9]  : Longueur uint32 big-endian du JSON de métadonnées
 * [10..]  : Métadonnées UTF-8 JSON suivies du snapshot binaire v86 `save_state()`
 */
const MAGIC_BYTES = [0x4d, 0x54, 0x53, 0x45] as const; // "MTSE"
const FORMAT_VERSION = 1;
const FLAG_GZIP = 0x01;

export interface SessionExportMetadata {
  username: string;
  hostname: string;
  exportedAt: string;
  app: "mysterious-terminal";
  rawStateSizeBytes: number;
}

async function gzipCompress(data: ArrayBuffer): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Blob([data])
      .stream()
      .pipeThrough(new CompressionStream("gzip"));
    const compressed = await new Response(stream).arrayBuffer();
    return new Uint8Array(compressed);
  } catch {
    return null;
  }
}

async function gzipDecompress(data: Uint8Array): Promise<ArrayBuffer> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error(
      "Votre navigateur ne supporte pas DecompressionStream (gzip) pour importer cette archive."
    );
  }
  const cleanBuffer = data.buffer.slice(
    data.byteOffset,
    data.byteOffset + data.byteLength
  ) as ArrayBuffer;
  const stream = new Blob([cleanBuffer])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

export async function createSessionExportBlob(
  stateBuffer: ArrayBuffer,
  info: { username: string; hostname: string }
): Promise<{ blob: Blob; filename: string }> {
  const meta: SessionExportMetadata = {
    username: info.username.trim(),
    hostname: info.hostname.trim(),
    exportedAt: new Date().toISOString(),
    app: "mysterious-terminal",
    rawStateSizeBytes: stateBuffer.byteLength,
  };

  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  const compressedPayload = await gzipCompress(stateBuffer);
  const isCompressed = compressedPayload !== null;
  const payloadBytes = compressedPayload ?? new Uint8Array(stateBuffer);

  const header = new Uint8Array(10);
  header[0] = MAGIC_BYTES[0];
  header[1] = MAGIC_BYTES[1];
  header[2] = MAGIC_BYTES[2];
  header[3] = MAGIC_BYTES[3];
  header[4] = FORMAT_VERSION;
  header[5] = isCompressed ? FLAG_GZIP : 0;

  const view = new DataView(header.buffer);
  view.setUint32(6, metaBytes.byteLength, false);

  const blob = new Blob([header, metaBytes, payloadBytes as BlobPart], {
    type: "application/octet-stream",
  });

  const dateStamp = new Date().toISOString().slice(0, 10);
  const safeUser = meta.username.replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeHost = meta.hostname.replace(/[^a-zA-Z0-9_-]/g, "_");
  const filename = `mysterious-terminal-${safeUser}@${safeHost}-${dateStamp}.mt-session`;

  return { blob, filename };
}

export function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function parseImportedSessionFile(
  file: File,
  fallbackInfo: { username: string; hostname: string }
): Promise<{ stateBuffer: ArrayBuffer; metadata: SavedSessionMetadata }> {
  const rawBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(rawBuffer);

  const hasMagic =
    bytes.byteLength >= 10 &&
    bytes[0] === MAGIC_BYTES[0] &&
    bytes[1] === MAGIC_BYTES[1] &&
    bytes[2] === MAGIC_BYTES[2] &&
    bytes[3] === MAGIC_BYTES[3];

  if (!hasMagic) {
    // Supporte également l'import direct d'un snapshot v86 brut (.bin / .state)
    return {
      stateBuffer: rawBuffer,
      metadata: {
        id: "imported-raw-session",
        username: fallbackInfo.username,
        hostname: fallbackInfo.hostname,
        updatedAt: new Date().toISOString(),
        stateSizeBytes: rawBuffer.byteLength,
        version: 1,
      },
    };
  }

  const version = bytes[4];
  if (version !== FORMAT_VERSION) {
    throw new Error(
      `Version de fichier de session non supportée (v${version}).`
    );
  }

  const flags = bytes[5];
  const view = new DataView(rawBuffer);
  const metaLen = view.getUint32(6, false);

  if (10 + metaLen > bytes.byteLength) {
    throw new Error("Fichier de session .mt-session tronqué ou invalide.");
  }

  const metaJson = new TextDecoder("utf-8").decode(
    bytes.subarray(10, 10 + metaLen)
  );
  const parsedMeta = JSON.parse(metaJson) as Partial<SessionExportMetadata>;
  const payloadSlice = bytes.subarray(10 + metaLen);

  const stateBuffer =
    (flags & FLAG_GZIP) !== 0
      ? await gzipDecompress(payloadSlice)
      : (payloadSlice.buffer.slice(
          payloadSlice.byteOffset,
          payloadSlice.byteOffset + payloadSlice.byteLength
        ) as ArrayBuffer);

  return {
    stateBuffer,
    metadata: {
      id: "imported-session",
      username: parsedMeta.username?.trim() || fallbackInfo.username,
      hostname: parsedMeta.hostname?.trim() || fallbackInfo.hostname,
      updatedAt: parsedMeta.exportedAt || new Date().toISOString(),
      stateSizeBytes: stateBuffer.byteLength,
      version: 1,
    },
  };
}
