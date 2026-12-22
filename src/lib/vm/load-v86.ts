import type { V86 as V86Class } from "v86";
import { V86_LOCAL_ASSETS } from "@/lib/config";

export type V86Constructor = typeof V86Class;

declare global {
  interface Window {
    V86?: V86Constructor;
  }
}

let pendingLoad: Promise<V86Constructor> | null = null;

/**
 * Charge le moteur navigateur `libv86.js` depuis `/v86/libv86.js` (côté client uniquement).
 * Évite d'embarquer le bundle Node/Closure dans Webpack et facilite la mise en cache PWA.
 */
export function loadV86Constructor(): Promise<V86Constructor> {
  if (typeof window === "undefined") {
    return Promise.reject(
      new Error("v86 ne peut être chargé que dans le navigateur.")
    );
  }

  if (window.V86) {
    return Promise.resolve(window.V86);
  }

  if (pendingLoad) {
    return pendingLoad;
  }

  pendingLoad = new Promise<V86Constructor>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-v86-runtime="true"]`
    );

    if (existing) {
      if (window.V86) {
        resolve(window.V86);
        return;
      }
      existing.addEventListener(
        "load",
        () => {
          if (window.V86) resolve(window.V86);
          else reject(new Error("libv86.js chargé mais window.V86 est absent."));
        },
        { once: true }
      );
      existing.addEventListener(
        "error",
        () => {
          pendingLoad = null;
          reject(new Error(`Impossible de charger ${V86_LOCAL_ASSETS.libJsPath}.`));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement("script");
    script.src = V86_LOCAL_ASSETS.libJsPath;
    script.async = true;
    script.dataset.v86Runtime = "true";

    script.onload = () => {
      if (window.V86) {
        resolve(window.V86);
      } else {
        pendingLoad = null;
        reject(new Error("libv86.js chargé mais window.V86 est introuvable."));
      }
    };

    script.onerror = () => {
      pendingLoad = null;
      script.remove();
      reject(
        new Error(
          `Échec du chargement du moteur ${V86_LOCAL_ASSETS.libJsPath} (vérifiez le cache ou la connexion).`
        )
      );
    };

    document.head.appendChild(script);
  });

  return pendingLoad;
}
