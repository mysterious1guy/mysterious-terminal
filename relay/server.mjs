/**
 * Mysterious Terminal — Micro-Relais Réseau Stateless (Wisp WebSocket -> TCP)
 *
 * Permet à la machine Debian 12 exécutée dans v86 d'accéder à Internet
 * (`apt update`, `apt install`, `curl`, `git`) tout en restant 100% stateless
 * et hébergeable gratuitement sur Render Free Tier (ou tout hôte Docker).
 */
import http from "node:http";
import { logging, server as wisp } from "@mercuryworkshop/wisp-js/server";

const PORT = Number.parseInt(process.env.PORT || "8080", 10);
const HOST = process.env.HOST || "0.0.0.0";
const LOG_LEVEL = (process.env.WISP_LOG_LEVEL || "WARN").toUpperCase();

// Origines autorisées séparées par des virgules (vide = toutes origines acceptées)
// Exemple production : ALLOWED_ORIGINS=https://mysterious-terminal.vercel.app,http://localhost:3000
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

// Durcissement SSRF & limites de flux
wisp.options.allow_private_ips = false;
wisp.options.allow_loopback_ips = false;
wisp.options.allow_direct_ip = true;
wisp.options.allow_tcp_streams = true;
wisp.options.allow_udp_streams = true;
wisp.options.dns_result_order = "ipv4first";
wisp.options.stream_limit_per_host = Number.parseInt(
  process.env.STREAM_LIMIT_PER_HOST || "64",
  10
);
wisp.options.stream_limit_total = Number.parseInt(
  process.env.STREAM_LIMIT_TOTAL || "256",
  10
);

// Optionnel : restreindre les ports TCP sortants (ex: PORT_WHITELIST=53,80,443,22,9418)
if (process.env.PORT_WHITELIST) {
  const ports = process.env.PORT_WHITELIST.split(",")
    .map((p) => Number.parseInt(p.trim(), 10))
    .filter((n) => Number.isInteger(n) && n > 0 && n <= 65535);
  if (ports.length > 0) {
    wisp.options.port_whitelist = ports;
  }
}

const levelMap = {
  DEBUG: logging.DEBUG,
  INFO: logging.INFO,
  WARN: logging.WARN,
  ERROR: logging.ERROR,
  NONE: logging.NONE,
};
logging.set_level(levelMap[LOG_LEVEL] ?? logging.WARN);

const server = http.createServer((req, res) => {
  const url = req.url || "/";
  if (url === "/" || url === "/health" || url === "/healthz") {
    const body = JSON.stringify({
      status: "ok",
      service: "mysterious-terminal-relay",
      protocol: "wisp",
      uptimeSeconds: Math.round(process.uptime()),
    });
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    });
    res.end(body);
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not Found");
});

server.on("upgrade", (req, socket, head) => {
  if (ALLOWED_ORIGINS.length > 0) {
    const origin = req.headers.origin || "";
    if (!ALLOWED_ORIGINS.includes(origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
  }

  wisp.routeRequest(req, socket, head);
});

server.listen(PORT, HOST, () => {
  console.log(
    `[mysterious-terminal-relay] Wisp WebSocket relay listening on ${HOST}:${PORT}`
  );
});

function shutdown(signal) {
  console.log(`[mysterious-terminal-relay] Received ${signal}, shutting down...`);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
