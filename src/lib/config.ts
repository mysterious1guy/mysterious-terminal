import type { NetworkRelayType, VMRuntimeConfig } from "@/types/vm";

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseOptionalPositiveInt(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseRelayType(value: string | undefined): NetworkRelayType {
  if (value === "ws" || value === "fetch" || value === "wisp") {
    return value;
  }
  return "wisp";
}

export function getVMRuntimeConfig(): VMRuntimeConfig {
  return {
    appUrl:
      process.env.NEXT_PUBLIC_APP_URL?.trim() ||
      "https://simple-vm.vercel.app",
    debianImageUrl: process.env.NEXT_PUBLIC_DEBIAN_IMAGE_URL?.trim() || "",
    debianStateUrl: process.env.NEXT_PUBLIC_DEBIAN_STATE_URL?.trim() || "",
    debianImageSizeBytes: parseOptionalPositiveInt(
      process.env.NEXT_PUBLIC_DEBIAN_IMAGE_SIZE_BYTES
    ),
    debianImageSha256:
      process.env.NEXT_PUBLIC_DEBIAN_IMAGE_SHA256?.trim() || null,
    networkRelayUrl: process.env.NEXT_PUBLIC_NETWORK_RELAY_URL?.trim() || "",
    networkRelayType: parseRelayType(
      process.env.NEXT_PUBLIC_NETWORK_RELAY_TYPE?.trim()
    ),
    memoryMb: parsePositiveInt(process.env.NEXT_PUBLIC_VM_MEMORY_MB, 512),
    vgaMemoryMb: parsePositiveInt(process.env.NEXT_PUBLIC_VM_VGA_MEMORY_MB, 8),
  };
}

export const V86_LOCAL_ASSETS = {
  libJsPath: "/v86/libv86.js",
  wasmPath: "/v86/v86.wasm",
  biosPath: "/v86/seabios.bin",
  vgaBiosPath: "/v86/vgabios.bin",
} as const;

export const DEFAULT_CREDENTIALS = {
  username: "etudiant",
  hostname: "debian-lab",
} as const;

export const ADMIN_API_URL =
  process.env.NEXT_PUBLIC_ADMIN_API_URL?.trim() ||
  "https://simple-vm-admin-api.mysterious1guy.workers.dev";

export const GOOGLE_DRIVE_CLIENT_ID =
  process.env.NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID?.trim() || "";
