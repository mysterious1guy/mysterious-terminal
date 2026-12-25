"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import {
  sendPresenceLeave,
  sendPresencePing,
} from "@/lib/telemetry/client-telemetry";

const PING_INTERVAL_MS = 25_000;

export interface VmPresenceDetail {
  vmUsername?: string;
  vmHostname?: string;
  vmStatus?: string;
}

export function broadcastVmPresenceContext(detail: VmPresenceDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<VmPresenceDetail>("mt-vm-context", { detail }));
}

export function LivePresenceTracker() {
  const pathname = usePathname() || "/";
  const vmContextRef = useRef<VmPresenceDetail>({});

  useEffect(() => {
    // Ne suit pas le tableau de bord administrateur lui-même
    if (pathname.startsWith("/admin")) return;

    const pingNow = () => {
      if (document.visibilityState === "hidden") return;
      void sendPresencePing({
        page: pathname,
        vmUsername: vmContextRef.current.vmUsername,
        vmHostname: vmContextRef.current.vmHostname,
        vmStatus: vmContextRef.current.vmStatus,
      });
    };

    const handleVmContext = (event: Event) => {
      const custom = event as CustomEvent<VmPresenceDetail>;
      vmContextRef.current = { ...vmContextRef.current, ...(custom.detail || {}) };
      pingNow();
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        pingNow();
      }
    };

    const handlePageHide = () => {
      sendPresenceLeave();
    };

    pingNow();
    const interval = window.setInterval(pingNow, PING_INTERVAL_MS);
    window.addEventListener("mt-vm-context", handleVmContext);
    window.addEventListener("online", pingNow);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("mt-vm-context", handleVmContext);
      window.removeEventListener("online", pingNow);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [pathname]);

  return null;
}
