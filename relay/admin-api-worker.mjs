/**
 * SIMPLE VM — API Admin Temps Réel & Commentaires Utilisateurs (Cloudflare Workers + D1)
 *
 * - Présence en direct (`POST /api/ping`, `POST /api/leave`) : appareil, OS, navigateur,
 *   écran, mode PWA, pays/ville Cloudflare (`request.cf`), page active et identifiant VM.
 * - Commentaires personnalisés (`POST /api/feedback`) : améliorations, bugs, idées, note.
 * - Tableau de bord Admin sécurisé (`POST /api/admin/login`, `GET /api/admin/dashboard`,
 *   `PATCH/DELETE /api/admin/feedback/:id`) protégé par mot de passe secret + jeton HMAC-SHA256.
 */

const ALLOWED_EXACT_ORIGINS = new Set([
  "https://simple-vm.vercel.app",
  "https://mysterious-terminal.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
]);

const ONLINE_WINDOW_MS = 65_000; // Considéré "en direct" si signal reçu dans les 65 dernières secondes
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // Session admin valable 24h
const ALLOWED_REDIRECT_URIS = new Set([
  "https://simple-vm.vercel.app/auth/google-drive/callback",
  "https://mysterious-terminal.vercel.app/auth/google-drive/callback",
  "http://localhost:3000/auth/google-drive/callback",
  "http://127.0.0.1:3000/auth/google-drive/callback",
]);

function isAllowedRedirectUri(uri) {
  if (!uri || typeof uri !== "string") return false;
  if (ALLOWED_REDIRECT_URIS.has(uri)) return true;
  if (/^https:\/\/simple-[a-z0-9-]+-mysterious12\.vercel\.app\/auth\/google-drive\/callback$/.test(uri)) {
    return true;
  }
  return false;
}

const ALLOWED_CATEGORIES = new Set(["improvement", "bug", "feature", "other"]);
const ALLOWED_STATUSES = new Set(["new", "read", "resolved"]);

function isOriginAllowed(origin) {
  if (!origin) return false;
  if (ALLOWED_EXACT_ORIGINS.has(origin)) return true;
  if (/^https:\/\/simple-[a-z0-9-]+-mysterious12\.vercel\.app$/.test(origin)) {
    return true;
  }
  return false;
}

function buildCorsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowedOrigin = isOriginAllowed(origin) ? origin : "https://simple-vm.vercel.app";
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function jsonResponse(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...buildCorsHeaders(request),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function cleanStr(val, maxLen) {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, maxLen);
}

function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

async function signHmac(secret, payload) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function createAdminToken(secret) {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const nonce = crypto.randomUUID();
  const payload = `${expiresAt}.${nonce}`;
  const sig = await signHmac(secret, payload);
  return { token: `${payload}.${sig}`, expiresAt };
}

async function verifyAdminToken(request, secret) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const token = auth.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  const exp = Number.parseInt(expStr, 10);
  if (!Number.isFinite(exp) || exp < Date.now() || !nonce || !sig) {
    return false;
  }
  const expected = await signHmac(secret, `${expStr}.${nonce}`);
  return constantTimeEqual(sig, expected);
}

function extractGeo(request) {
  const cf = request.cf || {};
  const country = typeof cf.country === "string" && cf.country ? cf.country.slice(0, 8) : "XX";
  const city = typeof cf.city === "string" && cf.city ? cf.city.slice(0, 64) : "";
  return { country, city };
}

function countBy(rows, field) {
  const map = new Map();
  for (const row of rows) {
    const key = String(row[field] || "Inconnu");
    map.set(key, (map.get(key) || 0) + 1);
  }
  return Array.from(map.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
    }

    if (path === "/" || path === "/health") {
      return jsonResponse(request, {
        ok: true,
        service: "simple-vm-admin-api",
        version: 1,
      });
    }

    // =========================================================================
    // 1. PRÉSENCE EN DIRECT (POST /api/ping et POST /api/leave)
    // =========================================================================
    if (path === "/api/ping" && request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse(request, { ok: false, error: "JSON invalide" }, 400);
      }

      const sessionId = cleanStr(body.sessionId, 64);
      if (!sessionId || !/^[a-zA-Z0-9_-]{8,64}$/.test(sessionId)) {
        return jsonResponse(request, { ok: false, error: "sessionId invalide" }, 400);
      }

      const now = Date.now();
      const { country, city } = extractGeo(request);
      const page = cleanStr(body.page, 80) || "/";
      const deviceType = cleanStr(body.deviceType, 24) || "desktop";
      const os = cleanStr(body.os, 40) || "Inconnu";
      const browser = cleanStr(body.browser, 40) || "Inconnu";
      const screen = cleanStr(body.screen, 24) || "";
      const isPwa = body.isPwa ? 1 : 0;
      const vmUsername = cleanStr(body.vmUsername, 40);
      const vmHostname = cleanStr(body.vmHostname, 64);
      const vmStatus = cleanStr(body.vmStatus, 32);

      await env.DB.prepare(
        `INSERT INTO presence_sessions (
           session_id, first_seen_at, last_seen_at, page, device_type, os, browser, screen,
           is_pwa, country, city, vm_username, vm_hostname, vm_status
         ) VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
         ON CONFLICT(session_id) DO UPDATE SET
           last_seen_at = excluded.last_seen_at,
           page = excluded.page,
           device_type = excluded.device_type,
           os = excluded.os,
           browser = excluded.browser,
           screen = excluded.screen,
           is_pwa = excluded.is_pwa,
           country = excluded.country,
           city = excluded.city,
           vm_username = CASE WHEN excluded.vm_username != '' THEN excluded.vm_username ELSE presence_sessions.vm_username END,
           vm_hostname = CASE WHEN excluded.vm_hostname != '' THEN excluded.vm_hostname ELSE presence_sessions.vm_hostname END,
           vm_status = excluded.vm_status`
      )
        .bind(
          sessionId,
          now,
          page,
          deviceType,
          os,
          browser,
          screen,
          isPwa,
          country,
          city,
          vmUsername,
          vmHostname,
          vmStatus
        )
        .run();

      return jsonResponse(request, { ok: true, ts: now });
    }

    if (path === "/api/leave" && request.method === "POST") {
      let body;
      try {
        const text = await request.text();
        body = JSON.parse(text);
      } catch {
        return jsonResponse(request, { ok: true });
      }
      const sessionId = cleanStr(body?.sessionId, 64);
      if (sessionId && /^[a-zA-Z0-9_-]{8,64}$/.test(sessionId)) {
        // Recule last_seen_at pour le retirer immédiatement des "en ligne maintenant" tout en gardant l'historique du jour
        await env.DB.prepare(
          `UPDATE presence_sessions SET last_seen_at = ?1 WHERE session_id = ?2`
        )
          .bind(Date.now() - ONLINE_WINDOW_MS - 5_000, sessionId)
          .run();
      }
      return jsonResponse(request, { ok: true });
    }

    // =========================================================================
    // 2. COMMENTAIRES / RETOURS UTILISATEURS (POST /api/feedback)
    // =========================================================================
    if (path === "/api/feedback" && request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse(request, { ok: false, error: "JSON invalide" }, 400);
      }

      const message = cleanStr(body.message, 2000);
      if (message.length < 3) {
        return jsonResponse(
          request,
          { ok: false, error: "Votre commentaire est trop court (minimum 3 caractères)." },
          400
        );
      }

      const rawCategory = cleanStr(body.category, 24) || "improvement";
      const category = ALLOWED_CATEGORIES.has(rawCategory) ? rawCategory : "other";
      const author = cleanStr(body.author, 60) || "Anonyme";
      const parsedRating = Number(body.rating);
      const rating =
        Number.isInteger(parsedRating) && parsedRating >= 1 && parsedRating <= 5
          ? parsedRating
          : null;

      const page = cleanStr(body.page, 80) || "/";
      const deviceType = cleanStr(body.deviceType, 24) || "desktop";
      const os = cleanStr(body.os, 40) || "Inconnu";
      const browser = cleanStr(body.browser, 40) || "Inconnu";
      const screen = cleanStr(body.screen, 24) || "";
      const { country, city } = extractGeo(request);
      const now = Date.now();

      const res = await env.DB.prepare(
        `INSERT INTO feedback_comments (
           created_at, author, category, rating, message, page,
           device_type, os, browser, screen, country, city, status
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'new')`
      )
        .bind(
          now,
          author,
          category,
          rating,
          message,
          page,
          deviceType,
          os,
          browser,
          screen,
          country,
          city
        )
        .run();

      return jsonResponse(request, {
        ok: true,
        id: res.meta?.last_row_id ?? null,
      });
    }

    // =========================================================================
    // 2b. GOOGLE DRIVE OAUTH 2.0 + PKCE (POST /api/gdrive/exchange & /refresh)
    // =========================================================================
    if (path === "/api/gdrive/exchange" && request.method === "POST") {
      if (!env.GOOGLE_DRIVE_CLIENT_ID || !env.GOOGLE_DRIVE_CLIENT_SECRET) {
        return jsonResponse(
          request,
          { ok: false, error: "Google Drive OAuth n'est pas encore activé côté serveur." },
          503
        );
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse(request, { ok: false, error: "JSON invalide" }, 400);
      }
      const code = cleanStr(body.code, 2048);
      const codeVerifier = cleanStr(body.codeVerifier, 256);
      const redirectUri = cleanStr(body.redirectUri, 256);
      if (!code || !codeVerifier || !isAllowedRedirectUri(redirectUri)) {
        return jsonResponse(request, { ok: false, error: "Paramètres OAuth invalides." }, 400);
      }

      const formBody = new URLSearchParams({
        client_id: env.GOOGLE_DRIVE_CLIENT_ID,
        client_secret: env.GOOGLE_DRIVE_CLIENT_SECRET,
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      });

      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: formBody.toString(),
      });
      const tokenJson = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson.access_token) {
        return jsonResponse(
          request,
          {
            ok: false,
            error: tokenJson.error_description || tokenJson.error || "Échec de l'échange OAuth Google.",
          },
          400
        );
      }

      // Vérifie que l'utilisateur a bien coché la case Google Drive (`drive.file`) sur l'écran granulaire Google
      const grantedScopes = String(tokenJson.scope || "").split(/\s+/);
      if (!grantedScopes.includes("https://www.googleapis.com/auth/drive.file")) {
        return jsonResponse(
          request,
          {
            ok: false,
            error:
              "Permission Google Drive non cochée : reconnectez-vous en cochant bien la case « Consulter, modifier, créer et supprimer uniquement les fichiers Google Drive spécifiques... » sur l'écran Google.",
          },
          400
        );
      }

      // Récupère l'adresse email affichée à l'utilisateur
      let email = "";
      try {
        const infoRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
          headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        });
        if (infoRes.ok) {
          const infoJson = await infoRes.json();
          if (typeof infoJson.email === "string") email = infoJson.email;
        }
      } catch {
        // Non bloquant
      }

      return jsonResponse(request, {
        ok: true,
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token || "",
        expiresIn: Number(tokenJson.expires_in) || 3500,
        email,
      });
    }

    if (path === "/api/gdrive/refresh" && request.method === "POST") {
      if (!env.GOOGLE_DRIVE_CLIENT_ID || !env.GOOGLE_DRIVE_CLIENT_SECRET) {
        return jsonResponse(
          request,
          { ok: false, error: "Google Drive OAuth n'est pas encore activé côté serveur." },
          503
        );
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse(request, { ok: false, error: "JSON invalide" }, 400);
      }
      const refreshToken = cleanStr(body.refreshToken, 2048);
      if (!refreshToken) {
        return jsonResponse(request, { ok: false, error: "refreshToken manquant." }, 400);
      }

      const formBody = new URLSearchParams({
        client_id: env.GOOGLE_DRIVE_CLIENT_ID,
        client_secret: env.GOOGLE_DRIVE_CLIENT_SECRET,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      });

      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: formBody.toString(),
      });
      const tokenJson = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson.access_token) {
        return jsonResponse(
          request,
          {
            ok: false,
            revoked: tokenJson.error === "invalid_grant",
            error: tokenJson.error_description || tokenJson.error || "Impossible de renouveler la session Google Drive.",
          },
          401
        );
      }

      return jsonResponse(request, {
        ok: true,
        accessToken: tokenJson.access_token,
        expiresIn: Number(tokenJson.expires_in) || 3500,
      });
    }

    // =========================================================================
    // 3. AUTHENTIFICATION ADMIN (POST /api/admin/login)
    // =========================================================================
    if (path === "/api/admin/login" && request.method === "POST") {
      if (!env.ADMIN_PASSWORD || !env.ADMIN_TOKEN_SECRET) {
        return jsonResponse(
          request,
          { ok: false, error: "Secrets admin non configurés côté Worker." },
          500
        );
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse(request, { ok: false, error: "JSON invalide" }, 400);
      }
      const password = typeof body.password === "string" ? body.password : "";
      if (!constantTimeEqual(password, env.ADMIN_PASSWORD)) {
        return jsonResponse(
          request,
          { ok: false, error: "Mot de passe administrateur incorrect." },
          401
        );
      }
      const { token, expiresAt } = await createAdminToken(env.ADMIN_TOKEN_SECRET);
      return jsonResponse(request, { ok: true, token, expiresAt });
    }

    // =========================================================================
    // 4. ROUTES ADMIN PROTÉGÉES (/api/admin/*)
    // =========================================================================
    if (path.startsWith("/api/admin/")) {
      const authorized = await verifyAdminToken(request, env.ADMIN_TOKEN_SECRET || "");
      if (!authorized) {
        return jsonResponse(
          request,
          { ok: false, error: "Non autorisé. Veuillez vous connecter." },
          401
        );
      }

      if (path === "/api/admin/dashboard" && request.method === "GET") {
        const now = Date.now();
        const onlineCutoff = now - ONLINE_WINDOW_MS;
        const dayCutoff = now - 24 * 60 * 60 * 1000;

        const [
          onlineRes,
          recentRes,
          todayCountRes,
          totalCountRes,
          feedbackRes,
          unreadRes,
        ] = await Promise.all([
          env.DB.prepare(
            `SELECT * FROM presence_sessions WHERE last_seen_at >= ?1 ORDER BY last_seen_at DESC LIMIT 200`
          )
            .bind(onlineCutoff)
            .all(),
          env.DB.prepare(
            `SELECT * FROM presence_sessions WHERE first_seen_at >= ?1 ORDER BY last_seen_at DESC LIMIT 60`
          )
            .bind(dayCutoff)
            .all(),
          env.DB.prepare(
            `SELECT COUNT(*) AS cnt FROM presence_sessions WHERE first_seen_at >= ?1`
          )
            .bind(dayCutoff)
            .first(),
          env.DB.prepare(`SELECT COUNT(*) AS cnt FROM presence_sessions`).first(),
          env.DB.prepare(
            `SELECT * FROM feedback_comments ORDER BY created_at DESC LIMIT 200`
          ).all(),
          env.DB.prepare(
            `SELECT COUNT(*) AS cnt FROM feedback_comments WHERE status = 'new'`
          ).first(),
        ]);

        const onlineNow = onlineRes.results || [];
        const recentSessions = recentRes.results || [];
        const feedback = feedbackRes.results || [];

        return jsonResponse(request, {
          ok: true,
          serverTime: now,
          onlineNow,
          recentSessions,
          feedback,
          stats: {
            onlineCount: onlineNow.length,
            todayUniqueSessions: Number(todayCountRes?.cnt || 0),
            totalSessions: Number(totalCountRes?.cnt || 0),
            totalFeedback: feedback.length,
            unreadFeedback: Number(unreadRes?.cnt || 0),
            byDevice: countBy(onlineNow.length > 0 ? onlineNow : recentSessions, "device_type"),
            byOs: countBy(onlineNow.length > 0 ? onlineNow : recentSessions, "os"),
            byBrowser: countBy(onlineNow.length > 0 ? onlineNow : recentSessions, "browser"),
            byCountry: countBy(onlineNow.length > 0 ? onlineNow : recentSessions, "country"),
          },
        });
      }

      const fbMatch = /^\/api\/admin\/feedback\/(\d+)$/.exec(path);
      if (fbMatch) {
        const id = Number.parseInt(fbMatch[1], 10);
        if (request.method === "PATCH") {
          let body;
          try {
            body = await request.json();
          } catch {
            return jsonResponse(request, { ok: false, error: "JSON invalide" }, 400);
          }
          const nextStatus = cleanStr(body.status, 16);
          if (!ALLOWED_STATUSES.has(nextStatus)) {
            return jsonResponse(request, { ok: false, error: "Statut invalide" }, 400);
          }
          await env.DB.prepare(
            `UPDATE feedback_comments SET status = ?1 WHERE id = ?2`
          )
            .bind(nextStatus, id)
            .run();
          return jsonResponse(request, { ok: true, id, status: nextStatus });
        }

        if (request.method === "DELETE") {
          await env.DB.prepare(`DELETE FROM feedback_comments WHERE id = ?1`)
            .bind(id)
            .run();
          return jsonResponse(request, { ok: true, id, deleted: true });
        }
      }
    }

    return jsonResponse(request, { ok: false, error: "Not Found" }, 404);
  },
};
