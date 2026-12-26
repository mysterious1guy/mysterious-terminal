/**
 * SIMPLE VM — Synchronisation temps réel entre onglets sur le même appareil
 * (BroadcastChannel + repli événement `storage`)
 *
 * Permet que toute modification (sauvegarde de session, renommage, changement de
 * stockage, connexion Google Drive, suppression) apparaisse instantanément dans
 * tous les autres onglets ouverts sur le même navigateur, et détecte si deux
 * machines Debian tournent simultanément dans deux onglets.
 */

const CHANNEL_NAME = "simple-vm-sync-v1";
const FALLBACK_KEY = "mt_tab_sync_ping_v1";

export type AppSyncEventType =
  | "session-saved"
  | "storage-changed"
  | "session-deleted"
  | "vm-tab-ping"
  | "vm-tab-pong";

export interface AppSyncMessage {
  type: AppSyncEventType;
  senderId: string;
  ts: number;
}

const TAB_ID =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

export function getCurrentTabId(): string {
  return TAB_ID;
}

export function broadcastAppSync(type: AppSyncEventType): void {
  if (typeof window === "undefined") return;
  const msg: AppSyncMessage = { type, senderId: TAB_ID, ts: Date.now() };
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.postMessage(msg);
      ch.close();
    }
  } catch {
    // Ignore BroadcastChannel issues
  }
  try {
    window.localStorage.setItem(FALLBACK_KEY, JSON.stringify(msg));
  } catch {
    // Ignore storage quota issues
  }
}

export function subscribeAppSync(
  handler: (msg: AppSyncMessage) => void
): () => void {
  if (typeof window === "undefined") return () => undefined;

  let ch: BroadcastChannel | null = null;
  let lastSeenTs = 0;

  const dispatch = (msg: AppSyncMessage | null) => {
    if (!msg || !msg.type || msg.senderId === TAB_ID) return;
    if (msg.ts <= lastSeenTs && msg.type !== "vm-tab-ping" && msg.type !== "vm-tab-pong") {
      return;
    }
    lastSeenTs = msg.ts;
    handler(msg);
  };

  try {
    if (typeof BroadcastChannel !== "undefined") {
      ch = new BroadcastChannel(CHANNEL_NAME);
      ch.onmessage = (evt) => dispatch(evt.data as AppSyncMessage);
    }
  } catch {
    // Fallback localStorage ci-dessous
  }

  const onStorage = (evt: StorageEvent) => {
    if (evt.key !== FALLBACK_KEY || !evt.newValue) return;
    try {
      dispatch(JSON.parse(evt.newValue) as AppSyncMessage);
    } catch {
      // Ignore invalid JSON
    }
  };
  window.addEventListener("storage", onStorage);

  return () => {
    window.removeEventListener("storage", onStorage);
    if (ch) {
      try {
        ch.close();
      } catch {
        // Ignore
      }
    }
  };
}
