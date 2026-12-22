import type { NetworkRelayType } from "@/types/vm";

export interface RelayHealthResult {
  reachable: boolean;
  latencyMs: number | null;
  reason: string;
}

function toBrowserWebSocketUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("wisps://")) {
    return `wss://${trimmed.slice("wisps://".length)}`;
  }
  if (trimmed.startsWith("wisp://")) {
    return `ws://${trimmed.slice("wisp://".length)}`;
  }
  if (trimmed.startsWith("https://")) {
    return `wss://${trimmed.slice("https://".length)}`;
  }
  if (trimmed.startsWith("http://")) {
    return `ws://${trimmed.slice("http://".length)}`;
  }
  if (trimmed.startsWith("ws://") || trimmed.startsWith("wss://")) {
    return trimmed;
  }
  return `wss://${trimmed}`;
}

/**
 * Teste rapidement l'accessibilité du micro-relais WebSocket sans jamais bloquer
 * le démarrage ni faire planter la VM en mode hors-ligne.
 */
export async function checkRelayConnectivity(
  rawRelayUrl: string,
  relayType: NetworkRelayType,
  timeoutMs = 4000
): Promise<RelayHealthResult> {
  if (typeof window === "undefined") {
    return { reachable: false, latencyMs: null, reason: "SSR" };
  }

  if (!navigator.onLine) {
    return { reachable: false, latencyMs: null, reason: "Navigateur hors-ligne" };
  }

  const trimmed = rawRelayUrl.trim();
  if (!trimmed) {
    return {
      reachable: false,
      latencyMs: null,
      reason: "Aucun relais configuré",
    };
  }

  if (relayType === "fetch" || trimmed === "fetch") {
    return {
      reachable: true,
      latencyMs: 0,
      reason: "Mode fetch actif",
    };
  }

  const wsUrl = toBrowserWebSocketUrl(trimmed);
  const startedAt = performance.now();

  return new Promise<RelayHealthResult>((resolve) => {
    let settled = false;
    let socket: WebSocket | null = null;

    const finish = (result: RelayHealthResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (socket) {
        try {
          socket.onopen = null;
          socket.onerror = null;
          socket.onclose = null;
          socket.close();
        } catch {
          // Ignore close errors
        }
      }
      resolve(result);
    };

    const timer = window.setTimeout(() => {
      finish({
        reachable: false,
        latencyMs: null,
        reason: "Délai d'attente dépassé (relais en veille ou injoignable)",
      });
    }, timeoutMs);

    try {
      socket = new WebSocket(wsUrl);
      socket.onopen = () => {
        finish({
          reachable: true,
          latencyMs: Math.round(performance.now() - startedAt),
          reason: "Connecté",
        });
      };
      socket.onerror = () => {
        finish({
          reachable: false,
          latencyMs: null,
          reason: "Relais WebSocket injoignable",
        });
      };
    } catch {
      finish({
        reachable: false,
        latencyMs: null,
        reason: "URL de relais WebSocket invalide",
      });
    }
  });
}
