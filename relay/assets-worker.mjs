/**
 * SIMPLE VM — Proxy CDN d'assets Debian (GitHub Releases -> Cloudflare Workers)
 *
 * Ajoute les en-têtes CORS + Cross-Origin-Resource-Policy: cross-origin requis
 * par COOP/COEP (SharedArrayBuffer / v86 WASM), et met en cache en mémoire
 * l'URL signée finale de GitHub Releases (évite la redirection 302 github.com
 * sur chaque chunk HTTP Range 512 Ko de v86 -> latence divisée par ~2).
 */

const REPO = "mysterious1guy/mysterious-terminal";
const DEFAULT_TAG = "debian12-assets";
const SIGNED_URL_TTL_MS = 180_000; // 3 minutes (les URLs signées GitHub durent ~5 min)

/** @type {Map<string, { url: string; expiresAt: number }>} */
const signedUrlCache = new Map();

function buildCorsCorpHeaders(request) {
  const reqHeaders = request.headers.get("Access-Control-Request-Headers");
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers":
      reqHeaders ||
      "Range, If-None-Match, If-Modified-Since, X-Accept-Encoding, Content-Type",
    "Access-Control-Expose-Headers":
      "Content-Length, Content-Range, Accept-Ranges, ETag, Content-Type, Content-Encoding",
    "Access-Control-Max-Age": "86400",
    "Cross-Origin-Resource-Policy": "cross-origin",
  };
}

async function resolveSignedReleaseUrl(tag, file) {
  const cacheKey = `${tag}/${file}`;
  const now = Date.now();
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return { url: cached.url, fromCache: true };
  }

  const githubUrl = `https://github.com/${REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(file)}`;
  const probe = await fetch(githubUrl, {
    method: "HEAD",
    headers: { "User-Agent": "SIMPLE-VM-Assets-Proxy/2.0" },
    redirect: "manual",
  });

  const location = probe.headers.get("Location");
  if (probe.status >= 300 && probe.status < 400 && location) {
    signedUrlCache.set(cacheKey, {
      url: location,
      expiresAt: now + SIGNED_URL_TTL_MS,
    });
    return { url: location, fromCache: false };
  }

  return { url: githubUrl, fromCache: false };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/+|\/+$/g, "");
    const corsHeaders = buildCorsCorpHeaders(request);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: corsHeaders,
      });
    }

    if (!path || path === "health") {
      return new Response(
        JSON.stringify({
          ok: true,
          service: "mysterious-terminal-assets",
          version: 2,
          repo: REPO,
          defaultTag: DEFAULT_TAG,
        }),
        {
          status: 200,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          },
        }
      );
    }

    const parts = path.split("/");
    let tag = DEFAULT_TAG;
    let file = "";

    if (parts.length === 1) {
      file = parts[0];
    } else if (parts.length === 2) {
      tag = parts[0];
      file = parts[1];
    } else {
      return new Response("Not Found", { status: 404, headers: corsHeaders });
    }

    if (!/^[A-Za-z0-9._-]+$/.test(tag) || !/^[A-Za-z0-9._-]+$/.test(file)) {
      return new Response("Invalid asset path", {
        status: 400,
        headers: corsHeaders,
      });
    }

    const upstreamHeaders = new Headers();
    upstreamHeaders.set("User-Agent", "SIMPLE-VM-Assets-Proxy/2.0");
    for (const h of ["Range", "If-None-Match", "If-Modified-Since"]) {
      const v = request.headers.get(h);
      if (v) upstreamHeaders.set(h, v);
    }

    const cacheKey = `${tag}/${file}`;
    let resolved = await resolveSignedReleaseUrl(tag, file);
    let upstream = await fetch(resolved.url, {
      method: request.method,
      headers: upstreamHeaders,
      redirect: "follow",
    });

    // Si l'URL signée en cache a expiré (403/404/410), réessaie immédiatement une fois avec une URL fraîche
    if (
      resolved.fromCache &&
      (upstream.status === 403 || upstream.status === 404 || upstream.status === 410)
    ) {
      signedUrlCache.delete(cacheKey);
      resolved = await resolveSignedReleaseUrl(tag, file);
      upstream = await fetch(resolved.url, {
        method: request.method,
        headers: upstreamHeaders,
        redirect: "follow",
      });
    }

    const responseHeaders = new Headers(upstream.headers);
    for (const [k, v] of Object.entries(corsHeaders)) {
      responseHeaders.set(k, v);
    }
    responseHeaders.delete("Content-Security-Policy");
    responseHeaders.delete("Set-Cookie");
    if (!responseHeaders.has("Accept-Ranges")) {
      responseHeaders.set("Accept-Ranges", "bytes");
    }
    if (upstream.ok) {
      responseHeaders.set("Cache-Control", "public, max-age=86400");
    }

    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  },
};
