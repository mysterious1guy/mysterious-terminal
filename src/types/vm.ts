export type NetworkRelayType = "wisp" | "ws" | "fetch";

export type AppThemeMode = "light" | "dark";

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
  username: string;
  hostname: string;
  updatedAt: string;
  stateSizeBytes: number;
  version: number;
  imageSha256?: string | null;
}

export interface UserHomeArchiveMetadata {
  username: string;
  hostname: string;
  updatedAt: string;
  sizeBytes: number;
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
  credentials: UserCredentials;
  resumeSavedSession: boolean;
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
