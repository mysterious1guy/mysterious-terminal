"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { GoogleDriveIcon } from "@/components/storage/GoogleDriveIcon";
import {
  clearPendingPkce,
  exchangeGoogleDriveCode,
  publishAuthCallbackResult,
  readPendingPkce,
} from "@/lib/storage/google-drive-sync";
import { broadcastAppSync } from "@/lib/storage/tab-sync";

export default function GoogleDriveCallbackPage() {
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Finalisation de la connexion à Google Drive...");

  useEffect(() => {
    let active = true;

    const run = async () => {
      const params = new URLSearchParams(window.location.search);
      const code = params.get("code");
      const state = params.get("state") || "";
      const oauthError = params.get("error");
      const pending = readPendingPkce();

      if (oauthError) {
        clearPendingPkce();
        const errMsg =
          oauthError === "access_denied"
            ? "Connexion Google Drive annulée."
            : `Erreur Google OAuth : ${oauthError}`;
        publishAuthCallbackResult({ ok: false, state, error: errMsg });
        if (active) {
          setStatus("error");
          setMessage(errMsg);
        }
        window.setTimeout(() => {
          window.close();
          if (pending?.returnPath) {
            window.location.replace(pending.returnPath);
          }
        }, 1200);
        return;
      }

      if (!code || !pending || pending.state !== state) {
        clearPendingPkce();
        const errMsg = "Session de connexion expirée ou invalide. Réessayez.";
        publishAuthCallbackResult({ ok: false, state, error: errMsg });
        if (active) {
          setStatus("error");
          setMessage(errMsg);
        }
        return;
      }

      const res = await exchangeGoogleDriveCode({
        code,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUri,
      });
      clearPendingPkce();

      if (!res.ok || !res.connection) {
        const errMsg = res.error || "Impossible de connecter Google Drive.";
        publishAuthCallbackResult({ ok: false, state, error: errMsg });
        if (active) {
          setStatus("error");
          setMessage(errMsg);
        }
        return;
      }

      publishAuthCallbackResult({
        ok: true,
        state,
        connection: res.connection,
      });
      broadcastAppSync("storage-changed");

      if (active) {
        setStatus("success");
        setMessage(
          `Google Drive connecté (${res.connection.email || "compte vérifié"}) ! Vous pouvez revenir sur SIMPLE VM.`
        );
      }

      // Ferme automatiquement le popup desktop ; sur mobile (redirection pleine page), revient à la page d'origine
      window.setTimeout(() => {
        window.close();
        window.setTimeout(() => {
          window.location.replace(pending.returnPath || "/");
        }, 400);
      }, 700);
    };

    void run();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--bg-primary)] text-[var(--text-primary)]">
      <div className="w-full max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-6 shadow-xl text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-xl bg-[var(--bg-secondary)] flex items-center justify-center">
          {status === "loading" ? (
            <Loader2 className="w-6 h-6 animate-spin text-[var(--accent-primary)]" />
          ) : status === "success" ? (
            <CheckCircle2 className="w-6 h-6 text-emerald-500" />
          ) : (
            <XCircle className="w-6 h-6 text-red-500" />
          )}
        </div>
        <div className="space-y-1">
          <h1 className="text-base font-extrabold flex items-center justify-center gap-1.5">
            <GoogleDriveIcon className="w-4 h-4 shrink-0" />
            Google Drive · SIMPLE VM
          </h1>
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">
            {message}
          </p>
        </div>
      </div>
    </div>
  );
}
