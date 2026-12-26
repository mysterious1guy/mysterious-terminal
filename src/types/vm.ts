export type NetworkRelayType = "wisp" | "ws" | "fetch";

export type AppThemeMode = "light" | "dark";

export type StoragePreferenceMode = "browser" | "pc-folder" | "google-drive";

export interface StorageAlertState {
  level: "warning" | "error";
  code:
    | "DRIVE_FULL"
    | "DISK_FULL"
    | "BROWSER_FULL"
    | "BROWSER_NEAR_FULL"
    | "PERMISSION_LOST"
    | "DRIVE_AUTH_EXPIRED"
    | "OFFLINE_PENDING";
  title: string;
  message: string;
}

export interface UserCredentials {
  username: string;
  hostname: string;
  userPassword: string;
  rootPassword: string;
}

export interface TerminalGeometry {
  cols: number;
  rows: number;
}

export interface VMRuntimeConfig {
  appUrl: string;
  debianImageUrl: string;
  debianStateUrl: string;
  debianImageSizeBytes: number | null;
  debianImageSha256: string | null;
  networkRelayUrl: string;
  networkRelayType: NetworkRelayType;
  memoryMb: number;
  vgaMemoryMb: number;
}

export type VMLifecycleStatus =
  | "idle"
  | "needs-image"
  | "downloading-assets"
  | "booting"
  | "provisioning"
  | "ready"
  | "saving"
  | "error";

export type ConnectivityStatus =
  | "offline-ready"
  | "online-relay-active"
  | "online-no-relay"
  | "checking";

export interface AssetDownloadProgress {
  assetName: string;
  loadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  fromCache: boolean;
}

export interface SavedSessionMetadata {
  id: string;
  sessionName?: string;
  username: string;
  hostname: string;
  updatedAt: string;
  stateSizeBytes: number;
  version: number;
  imageSha256?: string | null;
  storageMode?: StoragePreferenceMode;
  storageLabel?: string;
}

export interface UserHomeArchiveMetadata {
  sessionName?: string;
  username: string;
  hostname: string;
  updatedAt: string;
  sizeBytes: number;
  storageMode?: StoragePreferenceMode;
  storageLabel?: string;
}

export interface StorageUsageReport {
  backend: "opfs" | "indexeddb" | "none";
  persisted: boolean;
  usageBytes: number;
  quotaBytes: number;
  cachedImageBytes: number;
  cachedStateBytes: number;
  savedSessionBytes: number;
  savedHomeBytes: number;
}

export interface VMLaunchIntent {
  sessionName?: string;
  credentials: UserCredentials;
  resumeSavedSession: boolean;
  storageMode?: StoragePreferenceMode;
  customImageUrl?: string;
  customStateUrl?: string;
  customRelayUrl?: string;
  customRelayType?: NetworkRelayType;
}

export interface VMBootMedia {
  hdaFile?: File;
  hdaBuffer?: ArrayBuffer;
  hdaUrl?: string;
  hdaSizeBytes?: number | null;
  stateBuffer?: ArrayBuffer;
  stateUrl?: string;
  homeArchiveBuffer?: ArrayBuffer;
  biosBuffer?: ArrayBuffer;
  vgaBiosBuffer?: ArrayBuffer;
  isSavedUserSession?: boolean;
}

export interface HotUpdateResult {
  ok: boolean;
  channel: "ttyS1" | "ttyS0";
  message: string;
}

export interface DebianFsEntry {
  name: string;
  path: string;
  type: "dir" | "file" | "symlink";
  sizeBytes: number;
  permissions: string;
  mtimeEpoch: number;
}
