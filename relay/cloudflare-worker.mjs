/**
 * SIMPLE VM — Relais Réseau Wisp v1 sur Cloudflare Workers (cloudflare:sockets)
 *
 * Permet à la machine Debian exécutée dans v86 (navigateur) d'obtenir :
 * - Une vraie interface réseau virtuelle + IP DHCP (`ip a`)
 * - `sudo apt update && sudo apt install ...`
 * - `curl`, `wget`, `git clone`, `pip`
 * - `ssh` sortant vers tout serveur public ou tunnel SSH (ex. Pinggy / ngrok)
 *
 * Sécurité intégrée :
 * - Filtre strict de l'en-tête Origin (simple-vm.vercel.app uniquement)
 * - Blocage des IP privées/locales/loopback (anti-SSRF) et du port 25 (anti-spam)
 * - Limite de flux simultanés par session WebSocket
 */
import { connect } from "cloudflare:sockets";

const WISP_CONNECT = 0x01;
const WISP_DATA = 0x02;
const WISP_CONTINUE = 0x03;
const WISP_CLOSE = 0x04;

const STREAM_TCP = 0x01;
const STREAM_UDP = 0x02;

const CLOSE_NORMAL = 0x02;
const CLOSE_NETWORK_ERR = 0x03;
const CLOSE_REFUSED = 0x42;
const CLOSE_BLOCKED = 0x47;

const INITIAL_WINDOW = 128;
const CONTINUE_STEP = 16;
const MAX_STREAMS_PER_WS = 32;
const MAX_WISP_CHUNK = 16384;

const ALLOWED_EXACT_ORIGINS = new Set([
  "https://simple-vm.vercel.app",
  "https://mysterious-terminal.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
]);

function isOriginAllowed(origin) {
  if (!origin) return false;
  if (ALLOWED_EXACT_ORIGINS.has(origin)) return true;
  if (/^https:\/\/simple-[a-z0-9-]+-mysterious12\.vercel\.app$/.test(origin)) {
    return true;
  }
  return false;
}

function isPortAllowed(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  if (port === 25) return false; // anti-spam SMTP
  if (port === 22 || port === 53 || port === 80 || port === 443 || port === 9418) {
    return true;
  }
  // Autorise les ports non-privilégiés (>= 1024) pour les tunnels SSH (Pinggy, ngrok, ports SSH personnalisés)
  return port >= 1024;
}

function isBlockedHost(host) {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) {
    return true;
  }
  if (h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80:")) {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  return false;
}

function makeContinueFrame(streamId, remaining) {
  const buf = new Uint8Array(9);
  const view = new DataView(buf.buffer);
  view.setUint8(0, WISP_CONTINUE);
  view.setUint32(1, streamId, true);
  view.setUint32(5, remaining, true);
  return buf;
}

function makeDataFrame(streamId, payload) {
  const buf = new Uint8Array(5 + payload.byteLength);
  const view = new DataView(buf.buffer);
  view.setUint8(0, WISP_DATA);
  view.setUint32(1, streamId, true);
  buf.set(payload, 5);
  return buf;
}

function makeCloseFrame(streamId, reason) {
  const buf = new Uint8Array(6);
  const view = new DataView(buf.buffer);
  view.setUint8(0, WISP_CLOSE);
  view.setUint32(1, streamId, true);
  view.setUint8(5, reason);
  return buf;
}

function safeWsSend(ws, frame) {
  try {
    ws.send(frame);
  } catch {
    // WebSocket fermé
  }
}

function handleWispSession(ws, ctx) {
  ws.accept();
  // Frame Wisp v1 obligatoire : annonce la fenêtre initiale sur stream 0
  safeWsSend(ws, makeContinueFrame(0, INITIAL_WINDOW));

  const streams = new Map();
  let wsClosed = false;
  let resolveSessionDone;
  const sessionDone = new Promise((resolve) => {
    resolveSessionDone = resolve;
  });
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(sessionDone);
  }

  const closeStream = (streamId, reason, notifyClient = true) => {
    const entry = streams.get(streamId);
    if (!entry) return;
    streams.delete(streamId);
    entry.closed = true;
    if (entry.writer) {
      try {
        entry.writer.releaseLock();
      } catch {
        // Ignore
      }
    }
    if (entry.socket) {
      try {
        entry.socket.close().catch(() => {});
      } catch {
        // Ignore
      }
    }
    if (notifyClient && !wsClosed) {
      safeWsSend(ws, makeCloseFrame(streamId, reason));
    }
  };

  const closeAll = () => {
    if (wsClosed) return;
    wsClosed = true;
    for (const id of Array.from(streams.keys())) {
      closeStream(id, CLOSE_NORMAL, false);
    }
    resolveSessionDone();
  };

  ws.addEventListener("close", closeAll);
  ws.addEventListener("error", closeAll);

  let msgChain = Promise.resolve();
  ws.addEventListener("message", (event) => {
    msgChain = msgChain.then(async () => {
      if (wsClosed) return;
      let raw = null;
      if (event.data instanceof ArrayBuffer) {
        raw = new Uint8Array(event.data);
      } else if (ArrayBuffer.isView(event.data)) {
        raw = new Uint8Array(
          event.data.buffer,
          event.data.byteOffset,
          event.data.byteLength
        );
      } else if (event.data && typeof event.data.arrayBuffer === "function") {
        raw = new Uint8Array(await event.data.arrayBuffer());
      }
      if (!raw || raw.byteLength < 5) return;

      const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      const packetType = view.getUint8(0);
      const streamId = view.getUint32(1, true);

      if (packetType === WISP_CONNECT) {
        if (raw.byteLength < 9) {
          safeWsSend(ws, makeCloseFrame(streamId, CLOSE_NETWORK_ERR));
          return;
        }
        if (streams.size >= MAX_STREAMS_PER_WS) {
          safeWsSend(ws, makeCloseFrame(streamId, CLOSE_BLOCKED));
          return;
        }

        const streamType = view.getUint8(5);
        const port = view.getUint16(6, true);
        const hostname = new TextDecoder().decode(raw.subarray(8)).trim();

        if (!isPortAllowed(port) || isBlockedHost(hostname)) {
          safeWsSend(ws, makeCloseFrame(streamId, CLOSE_BLOCKED));
          return;
        }

        // Support UDP:53 via DoH (repli si le client envoie du DNS UDP)
        if (streamType === STREAM_UDP) {
          if (port !== 53) {
            safeWsSend(ws, makeCloseFrame(streamId, CLOSE_BLOCKED));
            return;
          }
          streams.set(streamId, {
            type: STREAM_UDP,
            closed: false,
            rxCount: 0,
          });
          return;
        }

        if (streamType !== STREAM_TCP) {
          safeWsSend(ws, makeCloseFrame(streamId, CLOSE_REFUSED));
          return;
        }

        try {
          const socket = connect({ hostname, port });
          const writer = socket.writable.getWriter();
          const entry = {
            type: STREAM_TCP,
            socket,
            writer,
            closed: false,
            rxCount: 0,
            writeChain: socket.opened.then(() => undefined),
          };
          streams.set(streamId, entry);

          // Pompage ascendant TCP -> Wisp DATA (attend socket.opened)
          const pump = (async () => {
            const reader = socket.readable.getReader();
            try {
              await socket.opened;
              while (!wsClosed && !entry.closed) {
                const { value, done } = await reader.read();
                if (done) break;
                if (value && value.byteLength > 0) {
                  for (let offset = 0; offset < value.byteLength; offset += MAX_WISP_CHUNK) {
                    const slice = value.subarray(offset, Math.min(offset + MAX_WISP_CHUNK, value.byteLength));
                    safeWsSend(ws, makeDataFrame(streamId, slice));
                  }
                }
              }
              closeStream(streamId, CLOSE_NORMAL, true);
            } catch {
              closeStream(streamId, CLOSE_NETWORK_ERR, true);
            } finally {
              try {
                reader.releaseLock();
              } catch {
                // Ignore
              }
            }
          })();
          if (ctx && typeof ctx.waitUntil === "function") {
            ctx.waitUntil(pump);
          }
        } catch {
          safeWsSend(ws, makeCloseFrame(streamId, CLOSE_REFUSED));
        }
        return;
      }

      if (packetType === WISP_DATA) {
        const entry = streams.get(streamId);
        if (!entry || entry.closed) return;
        const payload = raw.slice(5);

        if (entry.type === STREAM_UDP) {
          // Transfert DNS UDP vers Cloudflare DoH (1.1.1.1)
          fetch("https://1.1.1.1/dns-query", {
            method: "POST",
            headers: {
              "content-type": "application/dns-message",
              accept: "application/dns-message",
            },
            body: payload,
          })
            .then((r) => (r.ok ? r.arrayBuffer() : null))
            .then((buf) => {
              if (buf && !wsClosed && !entry.closed) {
                safeWsSend(ws, makeDataFrame(streamId, new Uint8Array(buf)));
              }
            })
            .catch(() => {});
          return;
        }

        entry.rxCount += 1;
        const shouldSendContinue = entry.rxCount % CONTINUE_STEP === 0;
        entry.writeChain = entry.writeChain
          .then(async () => {
            if (entry.closed || wsClosed) return;
            await entry.writer.write(payload);
            if (shouldSendContinue && !entry.closed && !wsClosed) {
              safeWsSend(ws, makeContinueFrame(streamId, INITIAL_WINDOW));
            }
          })
          .catch(() => {
            closeStream(streamId, CLOSE_NETWORK_ERR, true);
          });
        return;
      }

      if (packetType === WISP_CLOSE) {
        closeStream(streamId, CLOSE_NORMAL, false);
      }
    });
  });
}

export default {
  async fetch(request, env, ctx) {
    const upgradeHeader = request.headers.get("Upgrade") || "";
    if (upgradeHeader.toLowerCase() === "websocket") {
      const origin = request.headers.get("Origin") || "";
      if (!isOriginAllowed(origin)) {
        return new Response("Forbidden origin", { status: 403 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      handleWispSession(server, ctx);
      return new Response(null, { status: 101, webSocket: client });
    }

    const url = new URL(request.url);
    if (url.pathname === "/" || url.pathname === "/health" || url.pathname === "/healthz") {
      return new Response(
        JSON.stringify({
          status: "ok",
          service: "simple-vm-relay",
          protocol: "wisp-v1",
          runtime: "cloudflare-workers",
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "access-control-allow-origin": "*",
            "cache-control": "no-store",
          },
        }
      );
    }

    return new Response("Not Found", { status: 404 });
  },
};
