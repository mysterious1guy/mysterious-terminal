import { ADMIN_API_URL } from "@/lib/config";

export type FeedbackCategory = "improvement" | "bug" | "feature" | "other";

export interface ClientDeviceContext {
  deviceType: "mobile" | "tablet" | "desktop";
  os: string;
  browser: string;
  screen: string;
  isPwa: boolean;
}

const SESSION_STORAGE_KEY = "mt_live_session_id";

export function getOrCreateSessionId(): string {
  if (typeof window === "undefined") return "ssr-session";
  try {
    const existing = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const fresh =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().replace(/-/g, "")
        : `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return `s_${Date.now().toString(36)}`;
  }
}

export function detectClientDeviceContext(): ClientDeviceContext {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      deviceType: "desktop",
      os: "Inconnu",
      browser: "Inconnu",
      screen: "",
      isPwa: false,
    };
  }

  const ua = navigator.userAgent || "";
  const isTablet =
    /iPad|Tablet|PlayBook|Silk/i.test(ua) ||
    (/Android/i.test(ua) && !/Mobile/i.test(ua));
  const isMobile =
    !isTablet &&
    (/Mobi|Android|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) ||
      window.innerWidth < 640);
  const deviceType: ClientDeviceContext["deviceType"] = isTablet
    ? "tablet"
    : isMobile
      ? "mobile"
      : "desktop";

  let os = "Inconnu";
  if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/CrOS/i.test(ua)) os = "ChromeOS";
  else if (/Windows NT/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  const navWithBrave = navigator as Navigator & { brave?: { isBrave?: unknown } };
  let browser = "Inconnu";
  if (navWithBrave.brave || /Brave/i.test(ua)) browser = "Brave";
  else if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Chrome\//i.test(ua) && !/Edg\/|OPR\//i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari";

  const screen = `${window.screen?.width || window.innerWidth}x${window.screen?.height || window.innerHeight}`;
  const isPwa =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;

  return { deviceType, os, browser, screen, isPwa };
}

export interface PresencePingExtras {
  page: string;
  vmUsername?: string;
  vmHostname?: string;
  vmStatus?: string;
}

export async function sendPresencePing(extras: PresencePingExtras): Promise<void> {
  if (typeof window === "undefined" || !navigator.onLine || !ADMIN_API_URL) {
    return;
  }
  const ctx = detectClientDeviceContext();
  const payload = {
    sessionId: getOrCreateSessionId(),
    page: extras.page,
    deviceType: ctx.deviceType,
    os: ctx.os,
    browser: ctx.browser,
    screen: ctx.screen,
    isPwa: ctx.isPwa,
    vmUsername: extras.vmUsername || "",
    vmHostname: extras.vmHostname || "",
    vmStatus: extras.vmStatus || "",
  };
  try {
    await fetch(`${ADMIN_API_URL}/api/ping`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    });
  } catch {
    // Silencieux : ne perturbe jamais la VM ni le mode hors-ligne
  }
}

export function sendPresenceLeave(): void {
  if (typeof window === "undefined" || !navigator.onLine || !ADMIN_API_URL) {
    return;
  }
  const payload = JSON.stringify({ sessionId: getOrCreateSessionId() });
  try {
    if (typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon(
        `${ADMIN_API_URL}/api/leave`,
        new Blob([payload], { type: "text/plain;charset=UTF-8" })
      );
      return;
    }
    void fetch(`${ADMIN_API_URL}/api/leave`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    });
  } catch {
    // Ignore
  }
}

export async function submitUserFeedback(params: {
  author: string;
  category: FeedbackCategory;
  rating: number | null;
  message: string;
  page: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!ADMIN_API_URL) {
    return { ok: false, error: "API de commentaires non configurée." };
  }
  const ctx = detectClientDeviceContext();
  try {
    const res = await fetch(`${ADMIN_API_URL}/api/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        author: params.author.trim() || "Anonyme",
        category: params.category,
        rating: params.rating,
        message: params.message.trim(),
        page: params.page,
        deviceType: ctx.deviceType,
        os: ctx.os,
        browser: ctx.browser,
        screen: ctx.screen,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: data.error || "Impossible d'envoyer votre commentaire.",
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: "Connexion requise pour envoyer un commentaire.",
    };
  }
}
